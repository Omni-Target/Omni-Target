# Phase 5: product readiness, channel fit, geography and Meta interests

Authorised 2026-11-25, to begin once Phase 4 closed (closed 2026-11-25; policy version 3 active). Phase 5 decides, for a product the economics engine allows to be advertised, **whether it is ready**, **where it can be sold and advertised**, **which channels the evidence supports**, and **which Meta interests are real and relevant**. Every answer is explainable, and verified evidence is kept apart from assumptions.

## Constraints carried forward

- All work on `staging`; every PR targets `staging`; nothing on `main`, production data, credentials, configuration or deployments. New production requirements go on the release checklist.
- **The Phase 4 economics engine is the financial authority.** Phase 5 never overrides `DO_NOT_LAUNCH`, `BLOCKED` or `INSUFFICIENT_DATA`, never produces a budget, and can only add restrictions (never remove one).
- **Changed 2026-12-28 (Phase 6, D22):** the verdict `INSUFFICIENT_DATA` stands, but it no longer means "not ready" when only costs, rates or history are missing. Nor does `DO_NOT_LAUNCH`: the merchant is warned of the expected loss, and decides. Such a product needs attention, can be advertised, and gets the guidance below. Without a price or a store currency, or with `BLOCKED`, it is still `NOT_READY`. Readiness rules version 3, assessment version 2 (now 4 and 3; see Task 6). Records made under the earlier versions recompute under them. Where the rest of this document says "GO and PILOT only", read "products that may be advertised".
- No Meta campaign publishing, no advertising spend, no direct campaign creation.
- Deterministic, versioned rules. The AI writes copy from an evidence package; it never decides a location, an interest, a channel or a figure.
- Task-by-task PRs with Verify and Database CI.
- Decisions already made are not reopened.

## Task 1: audit of what exists (2026-11-28)

| Area | Where | What it does today | Problem |
|---|---|---|---|
| Market serviceability | `src/lib/shopify-readiness.ts:22` (`assessShopifyMarketReadiness`) | Store-level check: an active market and a shipping zone with active methods contain the country; a fulfilling location with stock | Never reaches the economics engine: `targetMarketServiced` (`src/modules/economics/recommend.ts:135`) is always `null`, so `TARGET_MARKET_NOT_SERVICED` never fires. Not per product (a product that does not ship, or is not in the market's catalogue, is not distinguished) |
| Locations in briefs | `src/lib/insights-engine.ts:181-189, 374-445, 572-584, 690` | The AI writes the locations. It is fed one **store-wide** top-locations list. For non-Tier-1 stores the prompt asks it to add "2–4 strategic international expansion cities … diaspora affinity" | Locations are inferred, not evidenced (GEO-03). International cities are recommended without measured cross-border demand, an active market or a shipping zone. The list is the same for every product |
| Tier-1 and diaspora | `src/lib/market-geography.ts:94, 648` | Tier-1 decided by currency; diaspora by a city list | Currency is not a market; heuristics presented as facts |
| Meta interests | `src/lib/meta-interest-resolver.ts:93-245, 353-434` | Seeds always start with "Online shopping"; category rules are fashion-specific regexes; live search via Graph **v19.0**; returns names only | IDs discarded; when the search fails or finds fewer than 3, **unverified seeds are returned in the same list as verified ones** (GEO-04); "premium" assumed when price data is missing (`:285`); a product outside fashion gets generic seeds |
| Meta API version | 7 call sites: `meta-interest-resolver.ts:307, 334`, `auth/meta/connect:25`, `auth/meta/callback:58, 81, 88`, `shopify/webhook:102` (Conversions API), `user/delete-account:20`, `dashboard/stats:49` | Hard-coded `v19.0` | Graph API v19.0 expired 2026-05-21 and Marketing API v19.0 on 2025-02-04 (Meta's changelog, read 2026-11-28). Calls are answered only because Meta auto-upgrades them. Marketing API **v25.0** is the only unexpired Marketing version; Graph v25.0 runs to 2028-07-29 |
| Meta targeting model | — | Interests treated as hard targeting | Marketing API v24.0 (October 2025) consolidated detailed-targeting interests; deprecated ones stopped delivering on 2026-01-15. For conversion objectives Meta applies Advantage+ audience, so interests act as **suggestions**, not limits. Interests must be re-verified when used, and presented as signals |
| Channel evidence | `orders` attribution columns (0051), `parseTrafficSource` | A per-product channel mix exists in the snapshot | No channel-fit judgement; Meta is the implicit default |
| Product readiness | `src/modules/quality/rules.ts` (Phase 3 flags), `src/lib/ad-readiness-score.ts` (store score), `src/lib/gateway-decision.ts` (selection) | Quality flags per field; a store-level readiness score | No per-product readiness verdict combining publication, content, fulfilment, returns, tracking and the economics verdict |

## Design

New module `src/modules/intelligence/` (pure rules, versioned) with repository functions over the canonical tables. Each result names its evidence and labels every statement:

- **verified**: observed in the shop's own Shopify data, or confirmed by Meta's API at a recorded time;
- **inferred**: produced by a stated, versioned rule (for example, a product type's typical channel), shown as an assumption;
- **unknown**: the evidence could not be read; never treated as negative.

### Order of authority

1. **Economics verdict (Phase 4).** `DO_NOT_LAUNCH`, `BLOCKED`, `INSUFFICIENT_DATA` stand. Nothing below changes them or their budget.
2. **Market serviceability** feeds the economics engine as `targetMarketServiced`: not serviced → `BLOCKED` (`TARGET_MARKET_NOT_SERVICED`); unknown → no restriction, stated.
3. **Readiness** can add blocking findings ("not ready to advertise") that hold any amount back until fixed; it never upgrades a verdict.
4. **Channel fit, geography and interests** are guidance attached to GO and PILOT products only. (Since 2026-12-28: to every product that may be advertised.)

### Market serviceability (feeds the engine)

For a product and a target country:

- **Serviced** when an **active** Shopify market contains the country, a delivery zone with active methods covers it (for products that require shipping), and a location that fulfils online orders holds stock.
- **Not serviced** when the market and shipping data were read and any of these is false.
- **Unknown** when the data could not be read (scopes, never synced). Unknown never blocks.
- **The target country** is the merchant's chosen target, defaulting to the shop's country. A cross-border target is recommended only with measured cross-border demand (orders shipped there), plus an active market and shipping (Phase 0 plan), and is kept apart from the domestic plan.

### Product geography

- **Where the product's buyers are,** from its own paid orders' shipping country, region and normalised city (S1's country-aware normalisation; raw values kept).
- **Hierarchy with labelled scope:** the product's own orders first, then its category or product type, then the store. Each level is used only above a minimum sample, and every location carries "measured from N orders, scope: product | category | store".
- **No invented locations.** The AI no longer writes locations; it may only phrase the ones the evidence gives. International expansion appears only as a separate, evidenced section.

### Channel fit

- **Evidence:** the product's paid orders by acquisition channel (Phase 3 attribution: visit source, UTM, referrer), first versus returning buyers (`customer_order_index`), days to conversion, and any tracked campaign results (Phase 4).
- **Output per channel** (Meta, Google search and shopping, TikTok, email and retention, organic): `supported` (measured share above a threshold with enough orders), `plausible` (a stated product-trait rule, labelled inferred), `unsupported`, or `unknown` (no attribution recorded). Each comes with its evidence.
- **Meta is not the default:** a product whose sales come from search is told so. Orders created through the API (no journey) are counted as unknown, never as direct.

### Readiness

Per product, each check is `pass`, `attention`, `fail` or `unknown`, with evidence and the fix:

| Check | From |
|---|---|
| Active, published to the online store, with a product page that opens | products (status, `online_store_url`, `published_at`); since 2026-12-29 a visit to the page |
| Images, description, category | Phase 3 quality flags |
| Price and compare-at price consistent | quality flags |
| Ships to the target market | market serviceability |
| Stock and fulfilment | economics inventory facts |
| Return eligibility and policy | quality flags; shop policies |
| Purchase tracking | Meta pixel or Conversions API connected; purchase-event basis confirmed (Phase 4) |
| Economics | the Phase 4 verdict and its reasons, quoted, never restated |

Overall: `READY`, `NEEDS_ATTENTION` (advertising allowed, fixes recommended) or `NOT_READY` (a failed blocking check: no product page, not shipped to the target market, no purchase tracking). `NOT_READY` holds back any amount.

### Meta interests

- **Seeds** come from the product's own evidence: Shopify category (taxonomy path), product type, title nouns and specification metafields. The AI may propose candidate terms, marked as hypotheses. "Online shopping" and fashion-only rules are removed.
- **Every recommended interest is verified** through Marketing API v25.0 (`search?type=adinterest`, `adinterestsuggestion`) at research time. Stored with its **ID**, name, path, topic, audience-size bounds, the API version and the time verified.
- **Unverified terms are never presented as interests.** They appear, if at all, as "not found in Meta's targeting options".
- **A result is not reused after 30 days without re-verification,** because Meta consolidates interests.
- **Presented as Advantage+ audience suggestions,** never as a promise that delivery is limited to them.
- **Relevance guards:** audience size, topic and commercial disambiguation (kept from the current resolver), gender only from the product's own evidence, and the price tier only when price data exists (never assumed premium).

### Recording and reproducibility

Each product assessment (serviceability, geography, channels, readiness, interests) is recorded with its rule version, inputs and outputs, alongside the economics run it used, and recomputes from what is stored. Meta's API answers are stored as inputs, so a recomputation never calls Meta.

## Rules and defaults (versioned in code, proposed for CEO review at completion)

| Rule | Default | Why |
|---|---|---|
| Product-level geography | ≥ 20 paid orders with a shipping address | Below that a product's own mix is noise; fall back to category, then store |
| Category-level geography | ≥ 50 paid orders | Same, at the wider scope |
| Store-level geography | ≥ 20 paid orders with a shipping address, else nothing is said about location | The last fallback still needs a sample |
| Target country | The shop's own country unless the merchant chooses another | The home market is the default plan |
| A location listed | ≥ 5% of the scope's orders and ≥ 3 orders | No single-order cities |
| Cross-border target | ≥ 10 paid orders shipped to the country in 365 days, plus an active market and shipping | Measured demand, not inference |
| Channel `supported` | ≥ 20% of the product's attributed paid orders and ≥ 10 orders | A channel that already sells the product |
| Attribution coverage | Channel fit is `unknown` below 30% of orders with a recorded journey | API-created or legacy orders carry no journey |
| Interest audience | ≥ 200,000 (lower bound) | Kept from the current resolver |
| Interest re-verification | after 30 days | Meta consolidates interests |
| Interest seeds | The category's deepest level and the one above it, the product type, interest-bearing specifications, title nouns; at most 8; no default term | Only the product's own evidence |
| Meta's suggestions | Asked when search finds 1–3 interests; at most 3, each confirmed by interest search | More signals, none unverified |
| Interest gender | An interest for one gender only when the product's evidence names that gender | Gender only from evidence |
| Interest price tier | Premium at ≥ 1.5 × the shop's median product price, only when both prices are known | Never assumed premium |
| Readiness holds an amount | Only when a blocking check fails: the economics verdict is not GO or PILOT; the product is inactive, or read and not published to the online store; the target market is not served; it is out of stock. A page never read is unknown, a published page without an address needs attention, and tracking never blocks | Only certain failures hold money back; unread evidence never does |
| Meta API version | Marketing and Graph **v25.0**, in one constant | The only version valid for both APIs today |

## Tasks

| # | Task | Migration |
|---|---|---|
| 1 | This audit and plan | none |
| 2 | Meta API version: one constant at v25.0 for all seven call sites, with tests; release-checklist note | none |
| 3 | Market serviceability per product and target country, fed to the economics engine as `targetMarketServiced` | none |
| 4 | Product geography evidence with labelled scope (briefs switch to it in task 8, with channels and interests) | 0061 |
| 5 | Channel fit from recorded order journeys | 0062 |
| 6 | Product readiness checks and the order of authority | none |
| 7 | Meta interest research: evidence seeds, verified results with IDs, storage, Advantage+ framing | 0063 |
| 8 | Integration: one recorded product assessment; briefs, PDF, plain text and planner render it; AI boundary tests | 0064 |

Tasks 3 and 6 needed no migration, so tasks 7 and 8 take 0063 and 0064 (the table first said 0064 and 0065).
| 9 | Verification on staging, before-and-after comparison, completion report | none |

## Acceptance criteria

- `TARGET_MARKET_NOT_SERVICED` fires for a product whose target country has no active market or shipping, and never on unknown data.
- No brief location, interest or channel comes from the AI; each carries its evidence and scope; international expansion only with measured demand.
- Every interest shown was verified by Meta's API, with its ID and the time verified; none unverified appears as an interest.
- No Phase 5 output changes a Phase 4 verdict or budget, except adding `TARGET_MARKET_NOT_SERVICED` or a `NOT_READY` hold (property-tested).
- Every assessment recomputes from its recorded inputs.
- Live checks on omni-beta and the dev store.

## Task results

### Task 2: one Meta API version (2026-11-28; no migration; #83)

- Ten hard-coded `v19.0` URLs in eight files now come from `src/lib/meta-api.ts`, at **v25.0**.
- `meta-api.test.ts` fails if any other `facebook.com/vNN.N` appears in the source.
- The release checklist lists three checks to make after release: Facebook Login permissions, a Conversions API test event, and interest search.

### Task 3: market serviceability (2026-11-28; no migration)

**Rules** (`src/modules/intelligence/serviceability.ts`, version 1), for a product and a target country (the shop's own country unless given):

| Check | Pass | Fail | Unknown |
|---|---|---|---|
| Market | an **active** Shopify market contains the country | the country is in no market, or only in a draft one | markets not read |
| Shipping (shipped products) | a zone with active rates covers the country (or rest of world) in a profile that covers every item, or in the **General (default) profile** when every custom profile covers it too | no zone with active rates covers it | shipping not read; only a custom profile covers it; the General profile covers it but a custom profile does not; or the stored context predates the General-profile flag |

- Products that are not shipped need no zone.
- Shipping not known counts as shipped.
- Overall: not serviced if any check fails; otherwise unknown if any is unknown; otherwise serviced.

**Found while building:** the stored zones carried Shopify's `coversAllItems` as "applies to all products". Shopify defines `coversAllItems` as a special profile whose rates override every assignment. The General profile, which serves every product not assigned to a custom profile, is marked by `default` (DeliveryProfile, Admin API 2026-10 documentation). Both test stores' General profiles read as custom, so every country would have been unknown. The shop-context reader now stores `default_profile`, and contexts read earlier are treated as unknown until refreshed.

**Order of authority** (`recommend.ts`):
- A target market that is not serviced turns a GO or PILOT into `BLOCKED` (`TARGET_MARKET_NOT_SERVICED`), with no amount.
- It never changes `DO_NOT_LAUNCH`, `INSUFFICIENT_DATA` or `BLOCKED`; there it is only noted.
- Serviced and unknown change nothing (property-tested on 200 random products).
- The assessment is stored with the recommendation (`market`), and recomputes exactly from the recorded arguments.
- Runs recorded before Phase 5 carry no assessment and are unchanged.

**Engine wiring.** `runAndRecordEconomics`:
- reads the stored shop context once per run (`shopMarketContext`, via `insight_shop_context`);
- assesses each product with its own shipping requirement;
- passes the result as `targetMarketServiced` and `market`.

A missing context gives unknown, never a block.

**Live on staging** (labelled test inputs; nothing published or spent):

| Store, target | Result |
|---|---|
| omni-beta, NG (home) | 27 of 27 serviced: active market "Nigeria"; zone "Domestic" in the General profile; no custom profile. Verdicts unchanged (1 GO, 25 PILOT, 1 DO NOT LAUNCH); 27 of 27 recompute |
| omni-beta, GH | 27 not serviced (no market contains GH, no zone ships there). The 26 GO and PILOT products become BLOCKED with no amount; the DO NOT LAUNCH product keeps its verdict; ₦0 allocated; 27 of 27 recompute |
| Dev store, US (home) | 3 of 3 serviced; verdicts unchanged (2 INSUFFICIENT DATA, 1 BLOCKED) |

**Tests:** 9 serviceability and order-of-authority tests, including the property test and recomputation.

**Limits:**
- Which products a custom shipping profile holds is not read, so a country served only by some profiles stays unknown.
- Market-level product availability (catalogues) is not read.
- Both are listed for Task 9's review.

### Task 4: product geography (2026-11-28; migration 0061)

**Evidence** (`product_geography_evidence`, 0061):
- Paid, non-test orders in the window (365 days) at three scopes: the product, its category (Shopify category, else product type), and the store.
- For each scope: the order count, how many carry a shipping country, and the top 25 countries, regions (country and province) and normalised cities.
- Counts only: no address line, postcode, name or customer is read.
- Access for the service role only.

**Rules** (`src/modules/intelligence/geography.ts`, version 1):

| Rule | Default |
|---|---|
| Scope | The product's own orders with ≥ 20 addressed orders; else its category with ≥ 50; else the store with ≥ 20; else nothing is said about location |
| Listing | A region or city in the target country at ≥ 5% of the scope's addressed orders and ≥ 3 orders; at most 8 |
| Cross-border demand | Another country with ≥ 10 paid orders. Recommended only when serviceability says Shopify can sell and deliver there; otherwise shown as demand Shopify cannot yet serve, or with unknown serviceability |

Every result states its scope and the number of orders it rests on, as verified counts.

**Integration moved:** briefs switch from AI-written locations to these results in task 8, together with channel fit and interests, so the brief and its prompt change once.

**Live on staging** (read only):

| Store | Result |
|---|---|
| omni-beta | 832 paid orders, all with an address. For 60 products: 1 product scope, 38 category, 21 store. Buyers concentrate in Lagos (271), Abuja (160), Port Harcourt (118) and Ibadan (69). Measured demand in GB (68), CA (57) and US (57), none of which Shopify serves, so none is recommended (the old prompt asked the AI for international cities by inference) |
| Dev store | 2 orders without a shipping address: nothing is said about location for its 17 products |

**Tests:**
- 7 unit tests, including a property test that no listed location falls below the thresholds;
- 2 database tests (scopes; unpaid, test and out-of-window orders excluded; isolation; access);
- the live check above.

### Task 5: channel fit (2026-11-28; migration 0062)

**Evidence** (`product_channel_evidence`, 0062):
- The product's and the store's paid, non-test orders in 365 days, grouped by the stored journey (Phase 3, 0051: referrer host, UTM source and medium, visit source) and sales channel.
- Each group is flagged for whether a journey was recorded, and counts first orders (`customer_order_index` = 1).
- No person is identified; access for the service role only.

**Rules** (`src/modules/intelligence/channels.ts`, version 1):
- **Classification:** each group is classed with the app's own `parseTrafficSource` into Meta, Google, TikTok, Pinterest, email, direct, other websites, point of sale, Shop app or other social.
- **Unknown journeys:** an order without a recorded journey is unknown, never direct. The old snapshot counted it as direct.
- **Scope:** the product's own orders with ≥ 20 attributed and ≥ 30% coverage; else the store's; else channel fit is unknown and the reason is stated.
- **Supported channels:** at ≥ 20% of attributed orders and ≥ 10 orders; others are present. Each channel gives its first-order share, which separates channels that win new buyers from those that bring buyers back.
- **Meta is not the default:** the explanation names the channels that sell the product, and how much Meta has brought, including none.
- No channel is inferred from product traits.

**Found while building:** `insights/canonical.ts` loads the AI and Shopify clients at import, so the channel rules carry their own copy of its six-line `attributionSites`, noted in the code.

**Live on staging** (read only):
- **omni-beta:** 0 of 832 paid orders, and the dev store's 0 of 2, carry a recorded visit; both stores' orders were created through the API.
- Channel fit is therefore unknown for all 77 products, which is stated. The old snapshot would have shown 100% "Direct / Organic".
- The measured paths are proven by the unit and database tests.

**Tests:**
- 8 unit tests: classification; unknown journeys; scope fallback; Meta absent or present; thresholds;
- 2 database tests: grouping; first orders; unpaid and test orders excluded; isolation; access;
- the live check.

### Task 6: product readiness (2026-11-28; no migration)

**Rules** (`src/modules/intelligence/readiness.ts`, version 1). Nine checks, each `pass`, `attention`, `fail` or `unknown`, with the evidence and the fix:

| Check | From | Blocking when it fails |
|---|---|---|
| Economics | the Phase 4 verdict and reasons, quoted | yes: anything but GO or PILOT |
| Product page | active, with an online-store URL | yes |
| Sells and ships to the target country | task 3 | yes: not serviced |
| Stock | the engine's stock facts | yes: out of stock |
| Images, description, price shown | Phase 3 quality flags | no |
| Refund policy | the shop's published policies, and the product's return flag | no |
| Purchase tracking | Omnitarget's Meta connection, or the merchant's confirmed purchase basis | never: Omnitarget cannot see a merchant's own pixel |

- **Overall:** `NOT_READY` when a blocking check fails, which sets `holds_budget`; `NEEDS_ATTENTION` when anything else is open or unknown; `READY` otherwise.
- **Never more advertisable:** readiness never makes a product more advertisable than the economics allows. A verdict other than GO or PILOT is always `NOT_READY` (tested). (Since 2026-12-28, except `DO_NOT_LAUNCH`, and `INSUFFICIENT_DATA` where only costs, rates or history are missing: those need attention.) The only new hold beyond the engine's own restrictions is a product with no product page.
- Unread evidence is unknown, never failed.

**Tests:** 5 unit tests: ready; each blocking failure; the economics verdict quoted, with a property check; attention items; unknown evidence. The live check comes with task 8, which assembles the inputs for real products.

**Version 2 (task 8):** the live check found product pages Shopify was never asked about, and published products without a page address, failing the product-page check. A page never read is now unknown, and a published product without an address needs attention (see Task 8).

**Version 4 (2026-12-29; assessment version 3; no migration):** whether shoppers can open the product's page is found out by opening it (`storefront.ts`).

- **Why:** the first gated brief said "Ready to advertise" for a product whose store asks visitors for a password. A missing page address does not prove a password: Shopify gives none for other reasons too.
- **How:** one request for the page's headers, to the store's own public address and with no credentials, made while the other reads run. It gives up after 5 seconds and never fails the assessment.
- **The three answers:**

| The visit | Product page | What the merchant reads |
|---|---|---|
| Ends on a product page | Pass | As before |
| Is sent to Shopify's password page | Fails, and stops the launch | "Not ready to launch": do not publish an ad until the password is removed |
| Anything else: refused, timed out, not found, or sent to another page | Not known | "Check the product page before you launch": Omnitarget could not confirm that shoppers can open it |

- **What it does not stop:** the brief, its budget and its credit. The status stays `NEEDS_ATTENTION`, so the brief gate and the database's rule on held budgets are unchanged. `launch` (`blocked` or `unconfirmed`) carries the consequence.
- **The writer is not told.** A store that is not open yet is no reason for a different ad.
- An inactive or unpublished product is still `NOT_READY`, and its page is judged as before.
- **Why not Shopify's own password setting:** the Admin API has one (`onlineStore.passwordProtection`). Its documentation names no scope, and a new scope would make every store reconnect.

### Task 7: Meta interest research (2026-11-30; migration 0063)

**Seeds** (`src/modules/intelligence/interests.ts`, rules version 1). Only the product's own evidence, in this order, at most 8, one per stem:

| Source | What is taken |
|---|---|
| Shopify category | The taxonomy path's deepest level, then the level above it ("Skiing & Snowboarding" gives Skiing and Snowboarding). A root level is too broad |
| Product type | Unless generic ("Other", "Test Gear") |
| Specifications | Activity, sport, hobby, style, theme, occasion, use, material, fabric, cuisine, pet type and flavour metafields, with metaobject references resolved. Never SEO text, sizes or other fields |
| Title nouns | The last noun, and it with the word before it, without numbers, sizes, colours or a vendor prefix |
| Hypotheses | Terms an AI proposes: searched last, and labelled. No caller passes any yet |

- There is no "Online shopping" default and no fashion-only rule.
- Gift cards are not researched, and neither is a product whose evidence gives nothing to search for.

**Verification** (`meta-interest-search.ts`; Marketing API v25.0, read only):
1. `search?type=adinterest` for each seed. A seed matches an interest whose name, without its disambiguation, is the seed, singular or plural.
2. When search found 1–3 interests, `adinterestsuggestion` from up to 3 of them.
3. Up to 3 of Meta's suggestions are confirmed by `adinterest` search, matched by Meta's ID. Suggestion answers carry no topic or audience bounds.

- **Token:**
  - it travels in the Authorization header, never in a URL;
  - the merchant's connected Meta token is used when there is one, else the app token;
  - if Meta refuses the merchant's token, the app token is used for the rest of the call;
  - each run records which token it used.
- **Rate limits:** a rate limit stops further requests. Terms not asked are unchecked, and the run is partial and asked again after 24 hours.

**Relevance guards** (every rejection is recorded with its reason):

| Guard | Rule |
|---|---|
| Interest | Meta's interests only, not its behaviours, demographics or job titles |
| Audience | Meta's lower bound ≥ 200,000, from interest search (a suggestion's size is not used) |
| Sense | Not a band, publication, place, company, part, chemical compound, software and the like; not another retailer |
| Topic | One of Meta's buying topics, or a commercial disambiguation such as "(sporting goods)" when Meta gives no topic. "News and entertainment" is not a buying topic |
| Gender | An interest for one gender only when the product's evidence names that gender (the target-gender specification, else the category, type or title) |
| Price tier | Premium at ≥ 1.5 × the shop's median product price, only when both are known. A premium product excludes bargain interests. Never assumed |

**Storage** (0063):
- **`product_interest_research`:** each run, with:
  - the rules version and the API version;
  - the token kind and the status;
  - the inputs, Meta's answers as received, and the output.
- **`product_interests`:** one row per term:
  - verified, with Meta's ID, name, path, topic, audience bounds and disambiguation, the seed that found it, how it was found, the API version and when Meta answered;
  - not found;
  - rejected, with the reason;
  - unchecked.
- **Constraints:** the database refuses a verified row without Meta's ID, its audience or the time it was verified.
- **Access:**
  - both tables are written only by `record_product_interest_research` and read by the service role;
  - RLS is on;
  - both are deleted with the shop, counted by `shop_synced_row_count`, and listed in the shop-keyed table guard.
- **Functions:** `product_interest_evidence` reads the seeds' evidence, and `latest_product_interest_research` each product's latest run.
- **Down:** `.down.sql` restores 0058's deletion functions. Tested locally, down then up; the functions match 0062's.

**Reuse and presentation:**
- **Reuse:** a stored run is reused when it is under 30 days old, and the terms it searches, the product's gender and the price tier are unchanged. Otherwise Meta is asked again first. Prices that move within a tier, and evidence text, do not force new research: the shop's median price moves with any product's price.
- **Stale research:** research older than 30 days shows nothing until it is verified again.
- **Framing:** interests are shown as suggestions for Advantage+ audience. Meta treats them as signals and can deliver beyond them.
- **Other terms:** not-found, rejected and unchecked terms are listed apart, never as interests.
- **Recomputation:** decides from the stored answers and never calls Meta (tested with Meta unreachable).

**The old resolver** (`src/lib/meta-interest-resolver.ts`):
- **Removed:** its "Online shopping" default and its fashion-only rules (apparel and beauty nouns, editorial-phrase translations, clothing, luxury and boutique anchors).
- **Its seeds now:** the product type, title nouns and the AI's phrases.
- **Unchanged until task 8:** its three callers, its guards and its fallback to unverified seeds. Task 8 switches the callers to this research and removes the resolver.

**Found while building, against Meta's live answers** (fixed before merge):
- **Non-interests in suggestions.** Meta's suggestions mix behaviours ("Facebook access (mobile)"), demographics ("Friends of…") and job titles in with interests. Only entries filed under "Interests" are taken.
- **Lookup by full name.** Interest search does not find "Snowboarding (skiing and snowboarding)" by its full name, but does find it as "Snowboarding". Confirmation therefore searches the name without its disambiguation, and matches by ID.
- **Audience sizes.** Suggestion audience sizes differ from search bounds: "Backcountry snowboarding" was suggested at 8.5 million, but its search lower bound is 42,755. Only search bounds are used.
- **Gender.** Meta suggested "Women's clothing" for a thermal top whose evidence names no gender; it is now rejected.
- **Staging data.** The draft rules had recorded 13 runs on staging. They were deleted, and the research was run again.

**Live on staging** (2026-11-30; nothing published, created or spent):
- **Token.** No merchant on staging has connected Meta, so every run used the app token. The merchant-token path is tested only with Meta mocked.
- **Products.** Each store was checked with one product per product type.

| Store | Result |
|---|---|
| omni-beta, 15 products | 13 researched: a gift card and a test product give nothing to search. 46 requests to Meta. 7 products have verified interests and 6 have none relevant: 13 verified terms, 24 not found, 12 rejected. All 13 runs recompute exactly. Asking again reused them, with no request |
| Dev store, 4 products | 3 researched with 15 requests, giving 5 verified terms. All recompute, and reuse made no request |

- **Snowboards:**
  - Snowboard (6003071930229, from the product type or title) and Snowboarding (6003512053894, Meta's suggestion);
  - rejected: "Skiing and snowboarding news and content" (a publisher), and "Backcountry snowboarding" (audience 42,755).
- **Jacket:** Jacket (6003281049823).
- **Anti-fog goggles (type Eyewear):**
  - Eyewear, and Meta's suggestion Polaroid Sunglasses;
  - "Goggles" was not found: Meta's only goggles interest is welding goggles.
- **Boots, bindings, a helmet and a balaclava:** none relevant. "Boots" finds only brands ("Boots UK", "Ugg boots") and "Helmet" a band, so nothing is shown rather than a guess.
- **Ski wax:** "Wax" (6003237331810).
- **Thermal top:**
  - Top, plus Meta's suggestions Clothing brands and retailers, and Vintage clothing;
  - rejected: "Women's clothing", for want of gender evidence.
- **Before:** the old resolver started every product from "Online shopping". Its topic list lacks "Sports and outdoors", so "Snowboard" and "Snowboarding" could never pass its guard.

**Tests:**
- **Unit** (`interests.test.ts`, 27):
  - seeds from each source, with no default and no fashion rule;
  - gender and price tier only from evidence;
  - every guard;
  - decisions from Meta's answers, the request order, and the stop on a rate limit;
  - a seeded property test over 300 runs: no verified interest Meta did not return with its ID, and none below the audience floor;
  - presentation, reuse, staleness and recomputation.
- **Mocked API** (`interest-research.test.ts`, 9). The orchestration and the Meta client run against a fake Graph endpoint:
  - the token travels only in the header, and the token kind is recorded;
  - a refused merchant token falls back to the app token;
  - with no token, or with Meta down, nothing is shown or recorded;
  - 30-day reuse and re-verification;
  - a term shared by several products is asked once;
  - recomputation with Meta unreachable.
- **Database:**
  - `product-interests.db.test.mjs` (4): the evidence, recording, constraints, isolation and access;
  - `interest-research.db.test.ts` (1): the app's orchestration on Postgres, covering storage, reuse, exact recomputation from `jsonb`, re-verification and deletion with the shop;
  - `commerce.db.test.mjs`: both tables in the shop-keyed guard and in shop deletion.
- **Boundary:** the intelligence module never calls a language model.
- **Old resolver:** its tests now assert no default and no fashion rule (3).
- **Live check:** `interests.live.test.ts`, as above.

### Task 8: integration (2026-11-30; migration 0064)

**One recorded product assessment** (`src/modules/intelligence/assessment.ts`, version 1; `assessment-service.ts`). For a brief's product, after the economics engine has run and recorded its recommendation:

1. **Quoted from the recorded run:** the economics verdict and its reasons, and the market serviceability (task 3) recorded with it. Neither is recomputed.
2. **Readiness** (task 6). It can hold an amount back; it never releases one.
3. **Guidance, for GO and PILOT products only:**
   - where buyers are (task 4);
   - which channels sell the product (task 5);
   - the Meta interests Meta confirmed (task 7, read only).

   Any other verdict gets no guidance, with the reason given.

**Recording** (0064, `product_assessments`):
- **What each assessment keeps:** its rule versions, its complete inputs, the economics run it quoted, and the interest research it used.
  - The inputs are the recorded recommendation, the product-page facts, the quality flags, the policies, tracking, and the geography, channel and interest evidence.
- **The table enforces the order of authority:**
  - guidance only with GO or PILOT;
  - any other verdict is `NOT_READY`;
  - the hold applies exactly when the product is `NOT_READY`.
- **`record_product_assessment` refuses:**
  - a verdict that is not the one the engine recorded for that run and product;
  - interest research that is not the product's own.
- **Access:** written only by that function, read by the service role, with RLS on. It is deleted with the shop, counted by `shop_synced_row_count`, and in the shop-keyed guard.
- **Down:** `.down.sql` restores 0063's deletion functions. Tested locally, down then up; the functions match 0063's.
- **Reads:** `latest_product_assessments` and `product_assessment`, the full record for recomputation.
- **Recomputation:** every assessment recomputes exactly from its stored inputs, without Meta or the database. This is property-tested over 300 random assessments, and checked live.

**Briefs:**
- **Generation** (`POST /api/campaigns/generate`):
  - the economics and then the assessment run after every model call (since Phase 6 Task 6, 2026-12-26: before the first one, so that the models can read the result);
  - the assessment quotes the run the economics just recorded;
  - the brief stores a bounded snapshot (`src/lib/brief-assessment.ts`).
- **Recalculation:** `POST /api/economics/brief` and saving the brief (`PUT /api/campaigns/[id]`) make the assessment again on the server, because readiness quotes the verdict and stock. A client-sent assessment is never stored.
- **Changed 2026-12-27 (Phase 6, Task 6):** a new brief or variation is written only when the readiness is READY or NEEDS_ATTENTION. A `NOT_READY` product, and one that could not be assessed, end the request before a model call or a charge. The readiness is reported before the guidance (`onReadiness`), so a slow Meta answer does not delay the decision. The guidance itself still never blocks a brief. When the guidance or the recording fails, the readiness stands, and `failed_steps` names the failure; before, the whole assessment was reported as unavailable. An assessment recorded without its guidance has `guidance_failed` in its inputs, so it still recomputes.
- **In a saved brief:** when it has no product, no economics or an error, the snapshot says why and carries no guidance.
- **Rendering:** the brief view, PDF and plain text render it through one wording function, `describeBriefAssessment`:
  - the brief view has a targeting panel and a readiness card;
  - the PDF has an audience card, a readiness block and the summary sheet's cities;
  - stored briefs are verified through `brief-renderings`.
- **The `NOT_READY` hold:** a GO or PILOT product that fails a blocking readiness check shows "Held" in place of every amount, in the planner, PDF and plain text. The economics stay as recorded.

**The AI no longer chooses a location or an interest:**
- **The targeting tool** (`ADVANTAGE_PLUS_TOOL`) has no `locations` or `seed_interests` field.
- **The prompts** say Omnitarget decides both. They no longer ask for international or diaspora cities, which were the prompt's Section 4, or for interests.
- **`generateRecommendations`** returns no locations and no "Online Shopping" defaults.
- **Profiles reused from older versions** (voice variations) are stripped of the AI targeting they stored.
- **The old resolver** (`src/lib/meta-interest-resolver.ts`) is removed, along with its three callers' uses: the brief route, the insights engine, and the retired `/api/generate-brief`, which now returns no interests.
- **Briefs saved before Phase 5** keep the AI's suggestions they stored, labelled as such, as Phase 4 kept older budget plans.
- **The suggested age range and gender** are still AI suggestions, as before: they are not a location, interest, channel or figure.

**Readiness version 2**, found by the live check:
- **The problem:** version 1 failed the product page whenever Shopify had given no page address, holding every product on both stores.
- **The causes:**
  - 99,927 omni-beta products (capacity fixtures) were imported before Omnitarget read product pages, so their page was never asked about;
  - Shopify returned no `onlineStoreUrl` for any product read since, including 28 it reports as published to the online store (`publishedAt`), as it does while a store's storefront is password-protected.
- **The rule now:**
  - a page never read is unknown;
  - a published product without an address needs attention;
  - an active product that is read and not published fails, and is blocking.
- **Earlier records:** version 1 was never recorded outside this task's first live run. Those 16 draft assessments were deleted from staging, and the check was run again.

**Boundary tests** (3 new):
- the targeting tool has no location or interest field, and the prompts ask for none;
- no source supplies a default interest, and the resolver is gone;
- the only file that both calls a model and uses the intelligence module is the brief route, which assesses after every model call and after the economics run it quotes. (Since Phase 6 Task 6 it assesses before the first model call, still after that economics run.)

**Live on staging** (2026-11-30; 0064 applied: 64 migrations, 0 pending; one active product per product type; nothing published, created or spent):

| Store | Result |
|---|---|
| omni-beta, 12 products | Economics run `51568cfc`: 3 PILOT, 2 DO NOT LAUNCH, 7 BLOCKED. All quoted unchanged; all recompute exactly |
| Dev store, 4 products | Run `2e63cab9`: 3 INSUFFICIENT DATA, 1 BLOCKED. All `NOT_READY` with no guidance, the reason given; all recompute |

On omni-beta, readiness found 11 products `NOT_READY` and 1 needing attention:
- **Selling Plans Ski Wax** (PILOT): needs attention, not held. It is published, but the storefront gives no address, and stock, refund policy and tracking need attention.
  - Guidance: buyers at store scope (830 orders: Lagos 271, Abuja 159, Port Harcourt 118, Ibadan 69); channel fit unknown, since the orders were created through the API; and Meta's "Wax" interest.
- **MIPS Ultralight Helmet and Precision Aluminum Bindings** (PILOT): held. They are not published to the online store, so an ad would have no page to open.
  - Their guidance is still given:
    - buyers at store scope for the helmet, and category scope (52 orders) for the bindings;
    - no relevant Meta interest for either.
- **The other 9:** `NOT_READY` through their economics verdict, with no guidance.

**Tests:**
- **Assessment and snapshot** (`assessment.test.ts`, 9):
  - guidance only for GO and PILOT;
  - the verdict quoted unchanged;
  - the hold;
  - a property test over 300 random inputs, with recomputation through jsonb key order;
  - strict parsing (an interest without Meta's ID or verification time is dropped);
  - the wording, and the hold's wording.
- **Rendering** (`brief-assessment-render.test.ts`, 6):
  - plain text and PDF show the assessment, never the AI's locations or interests;
  - held amounts appear nowhere;
  - assessment text is escaped;
  - briefs saved before Phase 5 are labelled.
- **Other unit tests:**
  - readiness version 2 (1 new);
  - reused profiles stripped (1 new);
  - timing grounding (2, rewritten);
  - the save route makes the assessment on the server and never stores a client-sent one (updated);
  - the boundaries (3 new).
- **Database:**
  - `product-assessments.db.test.mjs` (5): recording, the recorded-verdict check, the order of authority, research ownership, isolation and access, and deletion with the shop;
  - `commerce.db.test.mjs`: the shop-keyed guard and deletion.
- **Totals:** unit 1,214 and database 288, on a fresh database. The production build succeeds.
- **Live check:** `assessment.live.test.ts`, which is also readiness's live check.

**Limits, for task 9:**
- channel fit is unknown on both test stores (no recorded visits);
- the dev stores' storefronts give no page address;
- the merchant's own Meta token has not been exercised live.

### Task 9: verification, comparison and reports (2026-12-02; no migration)

**Verification** (`phase5.live.test.ts`). On each staging store, one active product per product type:
- an economics run for the home country, and one for Ghana, where neither store has a market or shipping;
- each product assessed and recorded;
- each brief rendered as plain text and PDF with AI-written locations and interests planted in its AI profile.

Nothing was published, created or spent.

| Acceptance criterion | omni-beta (Nigeria, 12 products) | Dev store (United States, 4) |
|---|---|---|
| `TARGET_MARKET_NOT_SERVICED` fires for an unserved target, never on unknown data | Ghana: the 3 PILOT products become BLOCKED with no amount; the 9 others are unchanged | Ghana: all 4 unchanged (3 INSUFFICIENT DATA, 1 BLOCKED) |
| No location, interest or channel from the AI; each with its evidence and scope; international only with measured demand | None of the planted AI strings reached the 12 plain-text and PDF briefs. Locations are labelled store or category scope, with counts. GB 68, CA 57 and US 56 are measured demand Shopify cannot serve, so none is recommended | None reached the 4 briefs. No guidance (verdicts) |
| Every interest shown verified by Meta, with its ID and the time | Wax (6003237331810, Marketing API v25.0, verified within 30 days) | No guidance |
| No Phase 5 output changes a verdict or budget, except `TARGET_MARKET_NOT_SERVICED` or a `NOT_READY` hold | Every assessment quotes its run's verdict. 2 PILOT products are held (not published to the online store); no held amount appears on any surface | Every verdict quoted |
| Every assessment recomputes from its recorded inputs | 12 of 12 | 4 of 4 |
| Live checks on omni-beta and the dev store | Done | Done |

**Property tests** behind the criteria:
- serviceability over 200 random products (task 3);
- interests over 300 random answer sets (task 7);
- assessments over 300 random inputs (task 8).

**Recorded on staging** (`phase5-task9-live`):
- omni-beta: economics runs `b767eb54` (home) and `45c514fc` (Ghana);
- dev store: runs `bbdbe340` and `f9768847`;
- 16 assessments.

**Before and after**, on the same omni-beta products. "Before" is production (`main@ad56bfc`), whose interest resolver is frozen in `test/legacy/` for this comparison only.

| | Before (production) | After (Phase 5) |
|---|---|---|
| Advertising in Ghana | The 3 PILOT products keep ₦110,602.20, ₦387,140.10 and ₦248,333.90: no serviceability check reached the engine | BLOCKED (`TARGET_MARKET_NOT_SERVICED`), no amount |
| Helmet and bindings, not on the online store | ₦387,140.10 and ₦248,333.90 shown | Held: an ad would have no page to open |
| Locations | The same list for every product (Lagos 32%, Abuja 20%, Port Harcourt 13%, Ibadan 8%, London 6%). For a Nigerian store, the prompt also asked the AI for 2–4 international or diaspora cities | Each product's scope with counts: the store's 821 orders for the wax and helmet, the category's 50 for the bindings (Lagos 15, Abuja 11, Port Harcourt 7, Enugu 3, Ibadan 3). Demand abroad shown, none recommended |
| Channel | "Direct / Organic", because orders created through the API were counted as direct | Unknown, with the reason |
| Interests | "Online shopping" for all 16 products on both stores. Snowboards, wax, helmet and bindings got "Online shopping, Clothing, E-commerce, Consumer electronics retailers"; the jacket got "Online shopping, Outerwear, Jacket, Clothing, Luxury goods". Names only, with no ID or verification time. The resolver here ran without the AI's own candidates, and the AI was told to include "Online shopping" | Wax: "Wax", with its Meta ID. Helmet and bindings: none relevant, with the terms not found listed. Others: no guidance, with the verdict as the reason |
| Readiness | None | 9 checks, each with evidence and the fix |

### Phase 5 closure (2026-12-02)

**Acceptance criteria:** met, as above. Verify and Database CI passed on every pull request, #82–#90 (and this task's). Migrations 0061–0064 are applied to staging, each with a tested `.down.sql`.

**Decisions for the CEO:** the rules and defaults above.

**Already decided, and open to review:**
- briefs saved before Phase 5 keep the AI suggestions they stored, labelled;
- the suggested age range and gender remain AI suggestions, since they are not a location, interest, channel or figure.

**Limits, and what must still be validated:**
1. **Channel fit** is unknown on both test stores, whose orders were created through the API with no recorded visits. Validate it on a store with real traffic.
2. **Market serviceability** does not read which products a custom shipping profile holds, nor market-level product availability. Countries served only that way stay unknown.
3. **Product pages on the test stores:** their storefronts give no page address (password-protected), so readiness says "needs attention" there.
4. **The merchant's own Meta token** has not been used live, since no staging merchant has connected Meta. The app token, and Meta's answer to it, have been.
5. **Meta's interest rate limits** at production volume are not yet measured. Research is reused for 30 days.
6. **The dev store's orders** have no shipping address, so nothing is said about location there.
7. **Production** keeps its current behaviour until release. The release checklist lists 0061–0064, the app credentials interest research needs, and how briefs change.

**Reports:** the completion report and the CEO's review of the defaults are private artifacts owned by the operator.
