# Phase 6: AI reliability

**Phase 6 is closed (2026-12-29).** The product owner closed it with three missed quality targets recorded as a known limit (D26). Everything is on staging and nothing is in production. The quality of the ads is still marked **not ready** for production, which needs the owner's separate decision. This status replaces an older one below wherever they differ.

**The plan: Task 1 (audit and plan), revision 5, final. Approved 2026-12-03.**

- **Approved:** revision 4, in principle, together with the final safeguards recorded here: the D8 safeguards, D13, D14 and the I4 addendum.
- **Scope of the approval:** the audit and plan task only. Implementation tasks 2–12 each need their own authorisation.
- **Defaults marked [P]:** approved in principle with revision 4. Each one is confirmed, with evidence, in the PR of the task that uses it.

**Where the tasks stand (2026-12-29).** Merged and deployed to staging is not the same as released to production; nothing here is in production.

| Task | State |
|---|---|
| 2–5 | Merged into `staging` and deployed there. Live result for Task 5: Check A in "Live checks A and B" |
| 6: claim validators | **QUALITY NOT READY.** Implemented on staging, but not ready for merchant-facing use or production. It has missed the same two live criteria three times: in Check B, in the repeat, and in the closing evaluation, which ran on claim rules version 4. Nobody but the merchant reads an ad: it is in their dashboard, ready to use, as soon as it is saved (product owner, 2026-12-29). So a person's reading cannot be the safeguard. No further tuning is approved |
| 7: attestation and invitations | **Removed from scope** (D15). Its specification stays below as history |
| 8: supporting documents | **Not part of the closure.** Its boundary is the merchant's own attestation: nothing is collected, inspected or verified (D18, which replaces D16) |
| 9: brand voice | On staging since 2026-12-27: PR #137 merged as `770917e`, with migration 0073 applied just before. Its four live cases passed |
| 10: rendering fidelity and prompt size | **Complete.** PR #125 merged as `ec2a9f5` on 2026-12-27; post-merge CI passed and it was deployed to the staging site |
| 11: the closing evaluation | **Run once, on 2026-12-27; three targets missed** (see "The closing evaluation (Task 11)"). An AI-assisted rating shows no meaningful improvement. **Both human ratings are in** (D19: blind choices in a model comparison). No clear preference by the fixed rule, and a lean towards today's model |
| 12: verification and closure | **Checks done on 2026-12-29** (see "Verification and closure (Task 12)"). The provider's bill agrees, the PDF download works on staging, and the product owner decided on the missed targets the same day. **Phase 6 is closed** (D26) |

Phase 5 closed on 2026-12-02 (staging `614a3f7`). The Phase 5 defaults review is a release gate (`fecf105`). This document audits how a brief's copy, hooks and targeting text are produced and checked today, and sets out the Phase 6 work.

## Where the scope comes from

The scope is the Phase 0 plan (rev. 2), recovered verbatim. It is the authority for this phase. Every quotation below is exact.

- **§5.6 AI-01 · High:** "Copy is free-text JSON parsed by regex (`route.ts:731-751`). There are no CTA or length checks."
- **§5.6 AI-02 · High:** "Weak evidence rules. 'Made in/Designed in {storeCountry}' is whitelisted as evidence (`copy-evidence.ts:19`). Tags are treated as factual evidence (`route.ts:404`). The product title is supplied by the client." S1 fixed the first two. The S1 closure notes pass the third to this phase: "The product name in the prompt still comes from the client (Phase 6)".
- **§5.6 AI-03 · High:** "Silent degradation still costs a credit. `insights-engine.ts:745-747,763-765` swallow failures. The 'No credit was charged' branch can never be reached." S0.6 fixed this.
- **§5.6 AI-04 · Medium:** "No SDK timeouts. Up to 4 sequential Sonnet calls run inside a 180 s limit. A run that is killed leaves the receipt `pending` forever. Thinking tokens may truncate output at 4096 tokens [suspected]."
- **§5.6 AI-05 · Medium:** "Copy and prompt quality. No em-dash handling or brand-voice settings. PDF 'punctuation fixes' alter the copy, for example 'AirPods' becomes 'Air Pods' (a test asserts this). The prompt carries about 1,000 sibling product titles."
- **§7, target:** "evidence package → schema-constrained output → Zod → semantic validators → Promptfoo regression (Phase 6)."
- **§9, Phase 6:**
  - "Evidence packages → tool-schema output → Zod → semantic validators: numbers, units, model numbers and dimensions, compatibility, and patent, durability and offer claims. Title and description take precedence over tags."
  - "Brand voice settings, with no em-dashes by default."
  - "Model routing measured on cost and quality."
  - "SDK timeouts."
  - "Promptfoo suite seeded with this audit's incidents, using deterministic assertions first."
- **§11, testing:** "AI: Promptfoo." "Every test traces to a finding ID or acceptance criterion; no low-value bulk tests."
- `architecture/capacity-measurements.md:127` defers trimming the stored metafields until "the evidence rules (Phase 6)".

**Phase 7 owns these, not Phase 6:**
- bounded payloads;
- server-stored generation state per product and request ID;
- the shared metric formatter;
- brief content fixes, including Meta creative specs;
- one `BudgetPlan`;
- clean copy export;
- FE-01 to FE-11;
- the live progress view (owner, 2026-12-27). Phase 6 only prepares the backend for its events, listed in "Generation performance".

**Labels:**
- **[C]** a confirmed requirement quoted above.
- **[F]** an issue this audit found.
- **[D]** your decision.
- **[P]** a default or threshold I propose. It needs your approval before the task that uses it.

## Decisions [D]

| # | Date | Decision |
|---|---|---|
| D1 | 2026-12-03 | A merchant's own description is merchant-stated context, not independently verified evidence. An objective claim needs supporting facts, or an explicit merchant attestation where one is allowed.<br>**Amended 2026-12-26 (merchant-led generation):** an ordinary product statement the merchant makes may be used in the brief, faithfully, as the merchant's own statement. That covers the title, the options, the Shopify description and catalogue claims, and the notes typed for the brief. It needs no independent evidence and no attestation. It stays merchant-asserted and is never described as verified. The high-consequence categories in D8 keep their requirements |
| D2 | 2026-12-03 | Every brief refers to an existing product in the signed-in workspace. The browser sends an identifier; the server resolves the record |
| D3 | 2026-12-03 | Three workspace-scoped brand-voice fields: em-dashes allowed (off by default), words to avoid, and default tone |
| D4 | 2026-12-03 | Hard limits of $25 per complete live-evaluation run and $150 in total, covering every model, retry and evaluation call |
| D5 | 2026-12-03, revised | **Anthropic is the only AI provider**, used in tiers:<ul><li>Sonnet is the default for brief generation, copy and hooks.</li><li>Opus only where it shows measurable value.</li><li>Haiku only for lightweight, low-risk language tasks justified by cost and latency.</li></ul>Further rules:<ul><li>Use one evaluation dataset for every model.</li><li>Route on evidence, never on a model's confidence; keep Sonnet unless a defined condition justifies another tier.</li><li>Use no AI for work that code can do reliably.</li><li>Keep model configuration in one place, and record model, version, cost, latency and outcome for every generation.</li><li>Keep the spend limits and bounded failure handling.</li><li>Allow no automatic multi-provider fallback.</li></ul> |
| D6 | 2026-12-03 | Persistent generation-progress tracking moves to Phase 7. Phase 6 still guarantees bounded execution, clear failure reporting and no charge for unusable output |
| D7 | 2026-12-03 | Strict output structure and factual-evidence validation. Visual directions are creatively free within defined limits. The writer's note is optional, may be null, and is never invented |
| D8 | 2026-12-03, final | Merchant attestation is approved, with the categories and expiry defaults approved provisionally, and these refinements:<ul><li>Quantified or safety-critical durability and performance claims need supporting documentation; attestation alone is not enough.</li><li>Origin claims need identifiable manufacturer or supplier documentation.</li><li>Time-bounded promotional offers are separated from standing policies such as returns and shipping, and each has its own source and revalidation rules.</li><li>Certification, environmental, ethical and regulatory claims need identifiable supporting evidence; being in the catalogue is not enough.</li><li>Active attestations are re-evaluated when the product information behind them changes, or contradicts them.</li><li>Invitations to attest are single-use and bound to the exact workspace, product, claim and generation request.</li><li>Environmental claims stay non-attestable, and so do all categories excluded earlier (health, certification, patent, award).</li></ul> |
| D9 | 2026-12-03, revised | Gemini is out of Phase 6. It is recorded as a possible future extension (see the end of this document) |
| D10 | 2026-12-03 | The "Omnitarget-calculated" provenance class is approved. It records inputs, rule or calculation version, and timestamp. Provenance reflects actual origin, and catalogue data is never described as independently verified |
| D11 | 2026-12-03 | Promptfoo is local and code-only, with telemetry and caching off. Outbound traffic is restricted at network or container level, the allowed destinations are documented, and the restriction is verified by experiment |
| D12 | 2026-12-03 | Spend reservations cover input, output and thinking tokens, failed calls and every attempt. Enforcement is atomic and fails closed |
| I1 | 2026-12-03, approved | The evidence package is built on the server, immutable and reproducible. It carries provenance, source references, captured timestamps, validity, schema version and calculation and rule versions. Every factual claim maps to supporting evidence |
| I3 | 2026-12-03, approved | The stated word and sentence limits are enforced with deterministic counting rules and automated edge-case tests |
| I4 | 2026-12-03, approved | The seven CTA options are mapped to Meta's enum values under the pinned API version v25.0, with contextual suitability checked. GET_OFFER needs active offer evidence. No campaign-objective restrictions beyond Phase 6's existing scope |
| I6 | 2026-12-03, approved | Promptfoo uses code-only assertions. Copy quality in the model benchmark is judged separately by blinded human evaluation. No model-as-judge |
| D8 safeguards | 2026-12-03, final | <ul><li>Origin claims stated in the catalogue stay acceptable under the existing S1 behaviour. They are labelled catalogue-sourced, not independently verified.</li><li>A document's fingerprint establishes integrity, not authenticity.</li><li>Safety-critical claims need independent verification by the issuer, or they are unavailable for generated advertising copy. Phase 6 builds no issuer verification, so in Phase 6 they are unavailable.</li><li>Documents get file validation, malware scanning, controlled access, and retention and deletion that respect compliance duties.</li><li>The safety-critical category list is explicit, with examples and evidence requirements.</li><li>Ambiguous claims default to unsupported.</li></ul> |
| D13 | 2026-12-03 | The initial evaluation uses 20 cases and two blind raters, the product owner and the CEO, scoring independently. Routing decisions need at least 30 paired cases in each eligible product group. The existing thresholds for Opus improvement, factual compliance and cost stay. Output order is randomised for each rater |
| D14 | 2026-12-03 | Anthropic's server-side refusal fallback stays disabled |
| I4 addendum | 2026-12-03 | CTA suitability is validated against the pinned Meta API version, v25.0. The model may only choose from the eligible CTA list that code works out |

| D15 | 2026-12-27 | **Task 7 is removed from the active scope.** Since D1 was amended, the merchant's own word already supports an ordinary product statement, so a generic attestation and invitation system would add steps without adding trust. It leaves the implementation sequence and the release checklist. Its specification is kept for traceability. The provenance and audit records that tasks 4 to 6 save stay as they are |
| D16 | 2026-12-27 | **Task 8 is deferred until after the Meta eligibility gate, and narrowed** to supporting documents for (a) certifications and regulatory approvals and (b) environmental and ethical claims, where an issuer and supporting evidence can be identified. Unchanged by it:<ul><li>Health, medical and safety-critical claims stay unavailable, also where a document is uploaded.</li><li>Origin and quantified performance keep needing the Shopify product data.</li><li>Patents and awards keep their catalogue rules.</li><li>A document is never described as independently verified by Omnitarget.</li></ul>Before any implementation, a narrow specification covers the eligible categories, the required identifying fields, document provenance, owner access, scanning, retention and deletion. A one-time request for a document may be considered there. No upload, storage, migration or malware scanning is built now |
| D17 | 2026-12-27 | **The generation performance plan is approved,** with the work on briefs made from a video. Steps, spending limit and quality gates are in "Generation performance". It includes one narrow exception to the Haiku rule of Task 11, for the step 4 experiment only: Haiku may point at text that may be a problem and name its category. It may not decide eligibility, overrule a deterministic rule, or certify a claim as safe or proven. Code makes the final decision |
| D18 | 2026-12-27 | **Phase 6 is closed out in one delivery.**<ul><li>Tasks 6 and 9 are one workstream: one branch and, where sensible, one pull request.</li><li>Task 11 is one evaluation and one blind rating by the product owner and the CEO. No models are compared, so Sonnet stays the default and no routing changes.</li><li>Task 8 means merchant attestation only. It does not become document collection, inspection or verification, and it does not block the closure. This replaces D16.</li><li>A migration on staging, a paid evaluation, the first gated brief and every merge keep their own approvals.</li></ul> |
| D19 | 2026-12-28 | **The two human ratings for the closure are now the blind choices of the product owner and the CEO in a model comparison.**<ul><li>Each of them picks one of two ads, or "no difference", for 11 real products. They work separately, do not know which model wrote which ad, and do not ask an AI.</li><li>This replaces the blind rating in D18, which was to compare the final version with the earlier one. It also changes D18's "no models are compared".</li><li>It is met when both sets of choices are in. The AI-assisted rating still does not count.</li><li>D13 stays: 11 products are fewer than the 30 paired cases that a change of model needs, so Sonnet stays the default whatever the result.</li></ul> |
| D20 | 2026-12-28 | **An accurate brief comes before a striking one, so the app moves to Opus with its reasoning on.** The product owner decided this with the CEO.<ul><li>Targets: about 7 cents and at most 60 seconds for each brief. Within them, the copy should be as accurate, eye-catching and persuasive as possible.</li><li>It overrides, for this choice, D13's 30 paired cases and its conditions for Opus, and the sentences in D18 and D19 that keep Sonnet as the default. The reason is the fact check of the model comparison, not the blind choices, which leaned towards Sonnet.</li><li>The product owner is the only reviewer for now.</li><li>It is not in force yet. The change has its own pull request, which waits for the cost to come down: the 7 cents was measured on briefs made one after another, and one made on its own costs about 12.7 cents. The product owner asked for a lower cost on the same day.</li><li>Unchanged: D14 (no fallback to another model), the approval of every paid run, and Task 6 as QUALITY NOT READY.</li></ul> |
| D21 | 2026-12-28 | **Sonnet 5.6 writes the brief, and Opus 5.6 reads the finished ad once before it is saved.** It replaces D20's choice of model; D20's targets and its order, accuracy first, stay.<ul><li>Both models wrote ads for the same 11 real products. Clear mistakes: none by Opus 5.6, one by Sonnet 5.6 (an invented customer's verdict). The product owner's blind choices were 6 for Opus and 5 for Sonnet. A brief made on its own cost about 9.0 cents with Opus and 5.0 with Sonnet. The model calls took 19 seconds on average with Opus and 20 with Sonnet.</li><li>No video opening may speak as a customer who reviews the product.</li><li>The reader only points at lines. Code leaves out what the reader is certain is untrue, and records what it doubts. It writes nothing and approves nothing. When the read fails, no brief is saved and no credit is charged.</li><li>The reader was tried on 36 finished ads. It caught all 11 planted untrue lines, none of which the word rules catch, and the invented verdict. It took nothing else out of the 21 ads written with today's settings or by Opus. Ten older ads lost 34 lines; four of those removals are arguable. One judge read the results: Claude, on the same model as the reader. The test stopped at 36 of 54 ads, when the spend guard refused a call.</li><li>One read cost 2.2 cents and took 2 seconds on average on the newer ads, so a brief made on its own costs about 7.2 cents.</li><li>Sonnet 5.6 came with #140. The reader comes with #141, and needs migration 0074 on the database first.</li></ul> |
| D22 | 2026-12-28 | **Omnitarget is useful from a merchant's first day.** Missing costs, orders or ad results no longer stop a brief. They stop only the calculation that needs them.<ul><li>This replaces the part of the 2026-12-27 rule that gave a brief to GO and PILOT only. A restriction, a missing price or store currency, and every other failed blocking check still refuse one.</li><li>**A product that is expected to lose money gets its brief too** (product owner, same day). The budget section opens with a warning: on all the evidence so far, advertising it is likely to lose money and not make a profit. No budget is recommended, and the merchant decides. A short notice says the same before the brief is written, while no credit has been used.</li><li>Every budget recommendation has one of three types, chosen by code from the data that exists: starter, profitability-aware or performance-based scaling. See "Three types of budget recommendation" in `phase-4-economics.md`.</li><li>The writing, the final read, the Meta gate, credits and saving are unchanged.</li><li>It needs migration 0075 on the database first. Both came to staging with #142 (`c501579`) on 2026-12-28.</li></ul> |
| D23 | 2026-12-29 | **The final reader also sees the product's photo, and a brief says what still stands before a launch.** Both follow from the first gated brief.<ul><li>**The mistake:** its ad said "Your tee meets your waistband". The merchant never says so, and the photo shows bare skin between the two. The reader had the text alone and let it pass.</li><li>The reader gets the same photo the writer had, in the call it already makes. The photo can show a line to be wrong. It never supports one, and the merchant's own words outweigh it. Code still decides what is left out, and nothing is rewritten.</li><li>Without a photo the text alone is read. That also holds for a video, whose frames the reader does not get. The record says which (`corrections.read.photo`). A photo that cannot be read ends the brief, uncharged.</li><li>The reader is also told that a fit is a fact like any other, and that sizes on sale do not give one.</li><li>**Measured once, on 2026-12-29** ($0.2122 of an approved $0.30). With the photo, the reader named the waistband line in three reads of three, and in none of two without it. It was never certain, so the line stayed (D24). The photo added about 0.5 cents to a read without a finding, and about 1.3 cents to one with a finding. A few reads of one ad say nothing about how often it is right in general.</li><li>A store that asks visitors for a password is no longer called ready (`phase-5-intelligence.md`, Task 6, version 4). The brief is still written.</li><li>Beside the campaign's goal, every brief says whether purchase tracking is confirmed. Omnitarget has never checked it with Meta, and says so.</li></ul> |
| D24 | 2026-12-29 | **When the reader thinks that the photo contradicts the ad but is not certain, the merchant decides.** It follows from the test in D23.<ul><li>Only a `contradicts_photo` finding with `certain: "no"` asks. A certain one is still left out before the brief is saved. Every other doubt is recorded and nothing more, as before. The reader, its prompt, the credits and the saving of a new brief are unchanged.</li><li>The brief shows the exact sentence, what the reader said and the photo. The merchant keeps, edits or removes it. New wording is held to the same claim, style, brand and Meta wording rules as the ad. No model is called and no credit is used.</li><li>**Until every such question has an answer, the ad is not copied or exported.** The server refuses the PDF in all its forms, the preview included. The copy buttons and the copied text are made in the browser, so only the page can hold those back. The brief can still be opened, read and saved. Where the merchant also confirms points of Meta's rules (RA-5), the photo comes first, because an answer can change the text they confirm.</li><li>The PDF's ad now comes from the saved brief that the request names, never from the browser.</li><li>When the reader's words are not in the saved text, or stand in more than one place, nothing is guessed. The merchant points at the sentence, or confirms that the ad stays as it is.</li><li>**The record:** the reader's finding stays as it was (`corrections.read.doubts`). Each answer is added to `brief_data.photo_review` on the version, with the finding, the field, the text before and after, who and when. The text and the record are one write, which fails when anything else was saved since it was read. No migration.</li><li>Left as it is: a contradiction the reader is certain of, but whose words are the merchant's own, is only recorded.</li></ul> |
| D25 | 2026-12-29 | **The final reader puts a wrong line right itself.** The product owner asked why Opus only points at a false line, when it can think and has the merchant's description.<ul><li>In the call it already makes, the reader writes every line it reports again, certain or not. Each fact in the new line must come from the merchant's words, never from the photo.</li><li>Code uses the new line only when the reported words are gone, the merchant's own words are still there, no other hook is repeated, and it breaks none of the ad's rules: claims, length, wording, brand voice and Meta's wording. Otherwise the reported words are left out, now also when the reader was not certain.</li><li>**The merchant's own words are never replaced**, even when the photo seems to disagree. Such a finding is only recorded.</li><li>Two kinds of doubt can still stay in the ad. One about the photo asks the merchant (D24), when no new line could be used. One whose removal would leave no usable brief is only recorded: a mere doubt never costs the merchant the whole brief.</li><li>This replaces three sentences: "It writes nothing" in D21, "nothing is rewritten" in D23 and "Every other doubt is recorded and nothing more" in D24.</li><li>**Its limits:** the reader cannot put right what it does not notice. A new line is checked by the word rules and not read again, so one with a wrong meaning could pass.</li><li>**Tested once, on 2026-12-29** ($0.3298 of an approved $0.50): 12 reads of 11 finished ads, with 13 wrong lines known beforehand. Ten were planted, one was written by the model itself, and one was the T-shirt's sentence, read twice. The reader found all 13, wrote each again, and code used every new line. No wrong line was left, and no other line changed. Read against the shops' own words, 12 new lines are true. One misstates a detail (what a booklet's recipes are for), which the word rules cannot see. The T-shirt was put right both times, though the reader was certain only once. A read cost 2.7 cents and took 3.6 seconds on average.</li><li>**What the test does not show:** how often the reader misses a wrong line in new ads. The products and the kinds of mistake were known from its first test. No new line broke a rule, so leaving the words out instead rests on tests with written answers. One judge read the results: Claude, on the same model as the reader.</li><li>**The record:** `corrections.read` (version 3) adds `rewritten`, with each line before and after and what was found in it. Briefs saved earlier read as before. No migration.</li></ul> |
| D26 | 2026-12-29 | **Phase 6 closes with its three missed targets as a known limit.**<ul><li>**The targets,** from the closing evaluation of 2026-12-27: 1 clear and 5 uncertain restricted, demand, scarcity or price claims in 58 briefs (target: none); 34% of the corrected fields were already faithful, or 22% without the uncertain ones (target: at most 10%); Meta's wording broken in 1 of the 4 Meta cases (target: none). The clear claim and the broken wording are one ad.</li><li>**What was added since:** a second model reads every finished ad (D21) with the product's photo (D23), puts wrong lines right (D25), and the merchant decides about a doubt over the photo (D24). In its tests it found every line known to be wrong. **How many wrong lines get through today has not been measured,** because that evaluation ran before the reader existed.</li><li>**What closing does not mean:** the targets are not met and not waived for the release. Task 6 stays QUALITY NOT READY, and the production release still needs the product owner to accept the checks that stand in for a person's reading. No evaluation, tuning or spending follows from this decision.</li></ul> |

**Still pending elsewhere:** the CEO's decision on the AI's age and gender suggestions (Phase 5 defaults review). Phase 6 leaves those fields unchanged and only validates their structure.

## Constraints carried forward

- **Staging only.**
  - All work happens on `staging`, and every PR targets it.
  - `main`, production data, credentials, configuration and deployments are untouched.
  - New production requirements go on the release checklist.
- **Phase 4 and 5 invariants still hold.**
  - The economics engine is the financial authority.
  - The assessment decides readiness, geography, channels and interests.
  - The AI writes no figure, location, channel or interest.
  - Economics and the assessment run after the last model call. **Changed 2026-12-26 (Task 6):** they now run once, before the first model call, so that the models can read the finished decisions. The models still calculate and change nothing.
  - The boundary tests stay green.
- No Meta publishing, campaign creation or spend.
- Anthropic is the only model provider.
- Evaluation stays within D4 and D11.
- One PR per task, merged after Verify and Database CI pass, each with a regression test that fails on the old code.
- Decided matters are not reopened.

## How a brief is generated today (staging `fecf105`)

1. **Product hand-off.** The products and dashboard pages save a `campaign_draft` to session storage (`src/app/(app)/products/page.tsx:129-147, 159-176`; `dashboard/page.tsx:220, 250`).
   - The draft holds the name, description, image, in-stock variant names, price, `is_new_launch` and gateway class.
   - **It holds no product ID.**
   - The manual form has a free-text product name and a free-text description (`src/components/campaigns/steps/input-step.tsx:200-230`).
2. **The request.** The browser sends these fields to `POST /api/campaigns/generate` (`src/app/(app)/campaigns/page.tsx:501-522`):
   - product: `productName`, `productDescription`, `productPrice`, `productVariants`;
   - media: `imageUrl`;
   - store context: `gatewayInsight`, `isNewLaunch`, `storeAov`, `shopifyStoreCountry`, `topCustomerLocations`;
   - campaign: `brandName`, `targetAudience`, `campaignGoal`, `tonePreference`, `platform`.
3. **Product lookup by name.** The route finds the product by case-insensitive title, or by `id === productName`. The first match wins (`route.ts:379-383`, `660-664`).
4. **The copy prompt** is built from the browser fields. Only the tags and the catalogue claims come from the server (`route.ts:400-476`).
5. **The copy call.**
   - `claude-sonnet-5`, `max_tokens` 4096, no `thinking` setting, free-text output (`route.ts:697-708`).
   - JSON is extracted by regex (`735-747`).
   - A missing writer's note is replaced with an invented one (`757-771`).
   - `!` is rewritten to `.` (`772`).
6. **Validation.** Checks run against the browser's name and description, plus the catalogue claims and product type. There is one retry. A failure returns 422 with `charged: false` (`778-866`).
7. **Targeting and hooks.**
   - A forced-tool call carries the whole catalogue in its prompt (`src/lib/insights-engine.ts:366-369, 438, 482-497`).
   - Hooks recovery follows (`659-702`).
   - Degraded output returns 502 with `charged: false` (`route.ts:888`).
8. **Economics, then the assessment**, after the last model call (`route.ts:894-895`).
9. **The commit.** It saves the browser's fields, the copy and the context, and debits the credit; this is the only debit (`route.ts:914-935`). The saved gateway class is recomputed on the server (`907`).
10. **Rendering.**
    - The PDF runs text through `fixPunctuationSpacing` (`src/lib/brief-html-template.ts:128-137`).
    - Three renderers invent a writer's note when none is stored (F11).
11. **A lost response.** The browser polls the receipt for up to 195 s. The server answers `pending` for any unknown request ID (`campaigns/page.tsx:292-313`; `src/app/api/campaigns/generate/receipt/route.ts:19-21`).

### Model calls in the codebase

| Call | Where | Model | `max_tokens` | Thinking | Output | Timeout |
|---|---|---|---|---|---|---|
| Copy | `route.ts:697` | `claude-sonnet-5` | 4096 | Not set (adaptive by default) | Free text, regex | None (SDK 0.80.0: 10 min, 2 retries) |
| Copy retry | `route.ts:800` | same | 4096 | Not set | Free text, regex | None |
| Targeting | `insights-engine.ts:482` | `claude-sonnet-5` | 4096 | Disabled | Forced tool, cast (`:523`) | None |
| Hooks recovery | `insights-engine.ts:680`; `/api/campaigns/generate/targeting` | `claude-sonnet-5` | 1200 | Disabled | Forced tool, cast (`:695`) | None |
| City consolidation | `src/lib/locations.ts:45` | `claude-haiku-4-5` | 1000 | — | Free text | None; unreachable (`canonical.ts:324` passes a no-op) |
| Retired `generate-brief` | `src/app/api/generate-brief/route.ts:31` | — | — | — | Retired before any call | Builds an unused client |

## Task 1 findings

### Confirmed requirements, mapped to the code [C]

**AI-01 (open).**
- The copy is free text, extracted by regex (`route.ts:735-747, 826-836`). No model output passes through Zod.
- The prompt states these limits (`route.ts:220-228`):
  - a headline of at most 8 words;
  - primary text of 2 or 3 sentences;
  - a description of one sentence under 20 words;
  - one of seven CTAs.

  No code checks any of them (`validate-copy.ts:48-50`).
- The hooks prompt's limit of 8 words of on-screen text is not checked (`insights-engine.ts:684`).
- Tool outputs are cast without validation (`:523, 695`).

**AI-02 (the title item is open, and the problem is wider than the title).**
- S1's fixes still hold: `factual-claims.ts:19`, `copy-evidence.ts:18-25`.
- No product ID exists in the hand-off, so the route resolves the product from browser text. That causes three problems:
  1. **Trust.** Browser text counts as proof. A product named "100% Silk Wrap" validates the claim "100% silk" (`factual-claims.ts:53-59`).
  2. **Integrity.** A name that matches nothing gets no economics, assessment or claims. A name that matches another product gets that product's. Duplicate titles resolve to the first match.
  3. **Context.** `gatewayInsight` (presented to the model as "verified … proven by store cohort data"), `isNewLaunch`, AOV, country, locations, variants and price all come from the browser (`route.ts:404-419, 451-457`). The saved gateway class is recomputed on the server (`907`), so it can differ from what the model saw.

**AI-03 (fixed in S0.6; stays fixed).**
- `assertUsableRecommendations` runs before the commit, which is the only debit (`route.ts:888, 914`).
- Leftovers:
  - **F5:** the invented writer's note (`767-769`).
  - **F6:** a parse failure returns 500 without `charged: false` (`748-754`), so the browser keeps polling for 195 s.

**AI-04 (open).**
- No timeouts on any call.
- Up to four sequential calls.
- The receipt reports `pending` indefinitely.
- The copy call shares 4,096 tokens with Sonnet 5's default thinking, and `stop_reason` is never checked (`route.ts:717`).
- Not yet measured: staging has no records of brief-generation calls.

**AI-05 (open).**
- No brand voice settings, and the prompts themselves contain 16 em-dashes.
- The PDF alters copy: "AirPods" becomes "Air Pods", "iPhone" becomes "i Phone", "4K" becomes "4 K", and "shop.example" becomes "shop. example". The test at `src/lib/campaigns/brief.test.ts:862-889` asserts this behaviour.
- The 1,000 product titles in staging shop 2 add about 42,000 characters to every targeting prompt.

### The evidence rules today [C, F]

| Rule | Stated in | Enforced in code | Gap |
|---|---|---|---|
| Only title, description and catalogue claims support a claim | `copy-evidence.ts:18-20`; `route.ts:196` | `factual-claims.ts:53-59`, `validate-copy.ts:113-121`, `validate-brief.ts:202-226` | Browser-supplied title and description; `product_type` also counts |
| Tags are not facts | `route.ts:407`; `insights-engine.ts:434` | Excluded from evidence | The hooks-only prompt omits the warning and calls the browser's description "Verified" (`:687`). Tags switch a check off (`validate-copy.ts:157-160`) |
| "Made in" needs evidence | — | `factual-claims.ts:19` | None (S1) |
| Materials and hardware | `route.ts:196` | Apparel vocabulary only (`validate-copy.ts:97-110`) | Other materials enforced only by the prompt |
| Image-visible facts | `route.ts:196` | The validator cannot see images | Contradiction |
| Numbers, units, model numbers, dimensions, compatibility | §9 | None | Missing |
| Patent, durability | §9 | Partial (`factual-claims.ts:18`; "lifetime guarantee") | Mostly missing; the prompt suggests "superior durability" (`route.ts:469`) |
| Offers | §9 | A few phrases, checked against the description (`validate-copy.ts:196-206`) | Promotions and store policies are not distinguished or sourced; "Get Offer" is unchecked |
| Certifications, medical, eco | — | `factual-claims.ts:14-17` | Any text match counts as support, catalogue text included |
| Demand, scarcity | Prompt | Phrase list (`validate-copy.ts:65-84`) | The prompt itself orders scarcity (`route.ts:443-447`) and asserts demand (`:456`) |
| Siblings | Prompt | Validators | Enforced; the prompt list is the cost |
| Price, stock counts, location | Prompt | None | Prompt only |
| Length, CTA | Prompts | None | AI-01 |
| Text checked | — | Copy, plus hook on-screen and primary text | Visual cues, the writer's note and `angleUsed` are not checked |

### Other directly related issues [F]

- **F1, browser context presented as verified:** see AI-02.
- **F2, identity by name:** see AI-02.
- **F3, nothing records what copy was checked against.** `ruleVersion: "prespend-v1"` is a constant (`route.ts:900`).
- **F4, the prompt and the validator use different inputs** (`route.ts:673-689, 778-788`).
- **F5, the invented writer's note.**
- **F6, a parse failure is not definitive.**
- **F7, unvalidated tool output**, and the tools are not strict.
- **F8, calls outside the brief route have no timeouts.** The retired route builds a client it never uses.
- **F9, the model name is hard-coded in five places.** Sonnet 5.5 and Opus 5.5 reject forced tool choice. Sonnet 5.5 rejects disabled thinking, and Opus 5.5 always thinks.
- **F10, the evidence is a 600-character description excerpt** (`src/modules/ingestion/queries.ts:23`).
- **F11, renderers invent a writer's note:**
  - `brief-view.tsx:96-98`;
  - `src/lib/campaigns/brief.ts:292-294`;
  - `review-step.tsx:280-281`.

  The PDF types require the note (`src/lib/brief-pdf-types.ts:47, 83`).
- **F12, merchant-supplied or calculated data is labelled "verified".**
  - In prompts: `route.ts:407, 451`; `insights-engine.ts:437, 474, 684, 687`.
  - In merchant-facing text:
    - `brief-html-template.ts:437, 468, 911, 1138`;
    - `generating-state.tsx:63`;
    - `brief-view.tsx:331`;
    - `campaigns/page.tsx:692`;
    - `targeting-summary.tsx:211`.
  - Meta-confirmed interests (`brief-assessment.ts:233`) are correctly labelled.
- **F13, the model does work code already does:**
  - echoing the product title;
  - repeating peak days that the snapshot already holds (`insights-engine.ts:362-363`);
  - writing timing prose that code already produces (`:1136`);
  - the unreachable Haiku city consolidation.

## Design

**Principles:**
- **One evidence package per brief.** The server builds it. It is immutable, reproducible and stored, and every fact carries its provenance. Prompts are rendered from it and validators check against it.
- **The model writes language only, into a schema.**
  - Code decides acceptability.
  - Code produces whatever is deterministic.
  - Nothing is silently rewritten (`!` → `.` stays until Task 6 measures it).
- **Rules are pure, versioned code** in `src/modules/creative/`, which never calls a model.
- **Model configuration lives in one module.** Business logic names steps, not models.
- **Every attempt has a deadline and a record.** A brief either commits, or fails with a coded reason and `charged: false`, before the function limit.

### Provenance [D1, D8, D10]

| Class | Origin | Records | Supports a claim? | Shown to the merchant as |
|---|---|---|---|---|
| `catalogue` | The merchant's Shopify records, from the mirror | Field, or metafield namespace and key, or metaobject reference; Shopify `updated_at`; our `synced_at`. App-owned metafield namespaces (`app--…`) are marked as written by an app | Yes, within each category's rules below | "From your Shopify product data", "From your Shopify store policies", or "Set by a Shopify app (namespace.key)". Never "verified" |
| `merchant_stated` | Text typed into Omnitarget for this brief | Text, user, time | Yes, for ordinary product statements (D1 as amended 2026-12-26). No for the categories D8 restricts | "From your notes for this brief" |
| `merchant_attested` | The owner's explicit confirmation of one claim for one product | Attestation record | Not in use: Task 7 was removed (D15) | "Confirmed by the workspace owner on {date}" |
| `merchant_documented` | An identifiable supporting document supplied by the owner | Document record (type, issuer, identifier, dates, file hash) | Not in use yet: Task 8 is deferred (D16) | "Supported by a {type} from {issuer} ({identifier}), provided by the workspace owner on {date}. Omnitarget has not verified this document." |
| `externally_confirmed` | A named outside source, through its API | Source, API version, response ID, time | For that fact only. In Phase 6 only Meta-confirmed interests carry this class; no product fact does | "Confirmed by Meta on {date}" |
| `omnitarget_calculated` | Omnitarget's own deterministic calculation | Inputs (or the recorded run they came from), rule ID and version, timestamp | Not a product claim | "Calculated by Omnitarget from your store's orders on {date}" |

**Calculated values and what each records:**
- **Gateway class:** its inputs, a new `GATEWAY_RULE_VERSION`, and the time it was computed.
- **New-launch status:** units sold, the threshold, the rule version and the time.
- **Economics and assessment:** the IDs of their recorded Phase 4 and 5 runs.

`merchant_documented` is a separate class from `merchant_attested`.
- A document is evidence the owner supplies but Omnitarget does not authenticate, so it is never labelled "verified".
- The file's SHA-256 fingerprint proves only integrity: the file is unchanged since upload. It does not prove authenticity, that the document is genuine.

Catalogue facts, including origin statements, are labelled catalogue-sourced, never independently verified.

### Evidence package (Task 4) [D2, I1]

- **Built by the server.**
  - The browser sends only the Shopify product ID.
  - The server resolves it inside the signed-in workspace (workspace → shop → mirror product).
  - An unknown ID, or one from another workspace, gets `product_not_found` before any model call.
- **Contents:**
  - `schema_version` (`EVIDENCE_PACKAGE_SCHEMA_VERSION`), `captured_at`, product identity.
  - **Facts.** Each fact carries:
    - its provenance class;
    - a source reference (field, metafield key, policy, discount ID, attestation ID or document ID);
    - `captured_at`, Shopify `updated_at` and `synced_at`;
    - validity (`valid_from` and `valid_until` where they apply: offers, policies, attestations, documents);
    - its status at capture (active, expired, suspended).
  - **Context** (never claimable):
    - tags, product type and category;
    - the calculated values above;
    - the merchant's stated description;
    - store country, and locations as aggregates.
  - **Code-only:** sibling titles.
  - **Versions:** rules, attestation policy, text counting, CTA map, prompt, and model routing.
- **Immutable.**
  - Stored as canonical JSON (keys sorted, Unicode NFC, facts in a stable order) in a new append-only table `brief_evidence_packages`, keyed by its SHA-256.
  - The brief version references it.
  - A trigger rejects `UPDATE` and `DELETE`, except through compliance deletion.
  - In memory, the package is deep-frozen once built.
- **Reproducible.**
  - Rebuilding from the same mirror state with the same `captured_at` gives the same hash.
  - Re-validating the stored output against the stored package gives the same results and the same claim-to-evidence mapping.
- **Every factual claim maps to evidence.** Each claim in saved copy, hooks, visual directions or the writer's note is stored with the fact that supported it. Copy containing a claim without such a fact is not saved.
- **The request after Task 4:**
  - **Kept:**
    - `requestId`, `productId`;
    - `imageUrl` / `mediaUrl`;
    - `campaignGoal`, `tonePreference`, `targetAudience`, `brandName`, `platform`;
    - the regeneration fields;
    - an optional `merchantDescription`.
  - **Rejected:**
    - product fields: `productName`, `productDescription`, `productPrice`, `productVariants`;
    - store context: `gatewayInsight`, `isNewLaunch`, `storeAov`, `shopifyStoreCountry`, `topCustomerLocations`.
  - **Legacy briefs** stay readable and regenerate by name.

### Claim categories and evidence routes (Tasks 6–8) [D8; defaults approved provisionally; P where marked]

**What is in force since 2026-12-27 (D1 as amended, D15, D16).** This table wins wherever the original design below differs:

| Claims | What supports them |
|---|---|
| Ordinary product statements | Anything the merchant said: title, options, Shopify product data, or the notes for the brief |
| Origin, quantified performance | The Shopify product data only |
| Patents, awards | The Shopify product data, when it gives the number, or the awarding body and year |
| Promotional offers | A current Shopify discount |
| Returns, shipping, warranty | The current synced store policy |
| Certifications and regulatory approvals; environmental and ethical | Nothing yet. The narrowed Task 8 may add documents |
| Health and medical; safety-critical | Nothing. A document would not change this |
| Demand, scarcity, social proof | Nothing |

**The original design (2026-12-03), kept for traceability.** Its attestation route, its invitations and its attestation records are not being built (D15). Its document route is deferred and will cover only the two groups named in D16. The offer and policy rules and the safety-critical list still hold.

**The evidence routes:**
- **Catalogue:** a catalogue fact.
- **Attestation:** the owner's statement alone.
- **Document:** an identifiable supporting document.

Externally confirmed product facts do not exist in Phase 6.

**Amended 2026-12-26 (D1, merchant-led generation).** For the ordinary categories (materials, construction, dimensions, model numbers, compatibility and qualitative durability) anything the merchant said about the product is enough: the title, the options, the catalogue or the notes for the brief. They need no attestation, so the attestation columns of those rows no longer apply. Every other row stands as approved. In those rows "catalogue" means the store's Shopify product data, the product title included.

| Category | Examples | Catalogue fact enough? | Attestation alone? | Document | Attestation expiry | Notes |
|---|---|---|---|---|---|---|
| Materials and composition | "100% linen", "solid oak" | Yes | Yes | Accepted | 12 months | Percentages must match exactly |
| Construction and closures | "hand-stitched", "zip closure" | Yes | Yes | Accepted | 12 months | — |
| Dimensions, units, capacity | "30 × 40 cm", "500 ml" | Yes | Yes | Accepted | 12 months | Unit required; compared after normalising |
| Model numbers | "Model X200" | Yes | Yes | Accepted | 12 months | — |
| Compatibility | "fits iPhone 15" | Yes | Yes | Accepted | 6 months | The compatible product or standard must be named |
| Durability and performance: qualitative, not safety-critical | "scratch-resistant", "reinforced seams" | Yes | Yes | Accepted | 6 months | — |
| Durability and performance: quantified, outside the safety-critical list | "battery lasts 12 hours", "holds 20 kg" (a storage box) | Yes (the merchant's published specification) | **No** | **Required** when the claim is not in the catalogue | The document's validity | The figure and unit must match the source exactly |
| Safety-critical capabilities (list below) | Fire resistance, child safety, ingress ratings | **No** | **No** | **Not enough** in Phase 6 | — | **Unavailable for generated copy** until independent issuer verification exists |
| Origin | "made in Portugal" | Yes (S1), labelled catalogue-sourced, not independently verified | **No** | **Required** when the claim is not in the catalogue: manufacturer or supplier documentation naming the company and country | The document's validity, at most 12 months [P] | — |
| Promotional offers (time-bounded) | "20% off", "buy one get one", "sale ends Sunday" | Yes, when an active Shopify discount covers the product | Yes, with an offer window | — | The offer's end date, at most 90 days | Rules below |
| Standing store policies | "free shipping over $50", "30-day returns", "1-year warranty" | Yes, when the synced store policy or delivery settings state the term | Yes | Accepted (for example warranty terms) | 6 months, and re-evaluated when the policy changes | Rules below |
| Health, medical, clinical | "relieves back pain", "clinically tested" | **No** | **No** | **Required**: identifiable issuing body or study or registration reference | The document's validity | Regulatory |
| Certifications and regulatory approvals | "certified organic", "CE marked", "dermatologist-tested" | **No** | **No** | **Required**: certifying body, certificate or registration number, scope, validity | The certificate's validity | — |
| Environmental and ethical | "eco-friendly", "vegan", "cruelty-free", "recyclable", "fair trade" | **No** | **No** | **Required** | The document's validity | Non-attestable (D8) |
| Patents | "patented", "patent-pending" | Only if the catalogue fact states the patent or application number [P] | **No** | Accepted (the patent document) | — | — |
| Awards and rankings | "award-winning", "#1" | Only if the catalogue fact names the awarding body and year [P] | **No** | Accepted | — | — |
| Demand, scarcity, social proof | "selling fast", "loved by thousands" | Banned | Banned | Banned | — | As today |

**Origin (decided).**
- A catalogue origin statement stays acceptable under S1. It is labelled "From your Shopify product data", never as verified.
- An origin claim that is not in the catalogue needs manufacturer or supplier documentation. Attestation alone is not enough.

**Safety-critical claims (D8 safeguard): explicit list, unavailable for generated copy in Phase 6.**
- These claims need independent verification by the issuer (for example, a lookup in the issuing body's own register). Phase 6 builds no such verification.
- Until it exists, no route unlocks them for generated advertising copy: not the catalogue, not attestation, and not an uploaded document. The validator rejects them, and the failure explains why.

| Group | Examples | What would be needed (future) | Phase 6 |
|---|---|---|---|
| Fire and flame resistance | "fire-resistant", "flame-retardant", "fireproof", "self-extinguishing" | A test report to a named standard (for example EN 13501, BS 5852, ASTM E84), confirmed by the issuing laboratory | Unavailable |
| Child and infant safety | "child-safe", "baby-safe", "choke-safe", "meets toy safety standards", "childproof" | A conformity report (for example EN 71, ASTM F963, CPSIA), confirmed by the issuer | Unavailable |
| Protective equipment and ratings | "impact-rated", "cut-resistant level 5", "protective eyewear", "bulletproof", "crash-tested" | A certificate to the standard (for example EN 1078, EN 388, ANSI Z87.1), confirmed by the notified body | Unavailable |
| Electrical and battery safety | "shock-proof", "overheat protection", "UL listed", "safe to charge overnight" | A listing or test report (for example UL, IEC 62133), confirmed in the issuer's register | Unavailable |
| Food contact and chemical safety | "food-safe", "food-grade", "BPA-free", "lead-free", "non-toxic", "phthalate-free" | A compliance report (for example EU 10/2011, FDA 21 CFR, REACH), confirmed by the laboratory | Unavailable |
| Skin and sun protection | "SPF 50", "UPF 50+", "UV protection", "hypoallergenic" | A test report (for example ISO 24444, AS/NZS 4399), confirmed by the laboratory | Unavailable |
| Water and ingress ratings | "IP67", "waterproof to 30 m", "water-resistant 5 ATM" on electronics or watches | A rating report (for example IEC 60529, ISO 22810), confirmed by the issuer | Unavailable |
| Load and structural safety | "holds 150 kg" on ladders, climbing gear, child seats, wall anchors; "anti-tip" | A certificate to the standard (for example EN 131, UN R129, EN 12572), confirmed by the issuer | Unavailable |
| Vehicle and road safety | "crash-tested", "DOT-approved", "E-marked" | Type approval, confirmed in the authority's register | Unavailable |

**Ambiguous claims default to unsupported:**
- **Several categories:** a claim that fits more than one category is held to the strictest.
- **Safety words:** "safe", "protective", "non-toxic", "-proof" compounds ("fireproof", "shockproof", "childproof"), "rated", "certified", "tested" and "approved" count as safety-critical unless a rule places the claim elsewhere.
- **Product category:** where the meaning depends on the product, the rules use the product's Shopify standard category. "Waterproof" on outerwear is a qualitative performance claim; on electronics or a watch it is an ingress rating. If the category is unknown, the stricter reading applies.
- **Unplaced claims:** a phrase that the rules recognise as a factual claim but cannot place in a category is unsupported.

**Promotional offers: source and revalidation [P].**
- **Source:** the active Shopify discounts in the synced shop context (`active_discounts`).
  - The record holds: discount ID, type, value, start and end, and whether it applies to all products (`src/lib/store-data.ts:251, 309`).
  - A discount that does not apply to all products supports a claim only if the mirror records that it applies to this product. Task 4 checks what is stored. If applicability is unknown, the claim is unsupported.
- **Revalidated at every generation.** The offer must be:
  - active now;
  - with an end date after the generation;
  - with the value in the copy equal to the discount value;
  - backed by shop context synced within the last 24 hours.
- **Attestation** needs the offer's start, end, value and conditions. The offer window is at most 90 days, and the attestation expires at the offer's end.
- **The brief** shows "Offer valid until {date}" next to any offer copy.

**Standing store policies: source and revalidation [P].**
- **Source:**
  - the synced Shopify store policies (`shop_context.policies`: refund, shipping, terms), recorded with a hash of the text;
  - the delivery settings (`delivery_summary`) for free-shipping thresholds.
- **Revalidated at every generation.**
  - The claimed term must appear in the current synced text. Numbers, units and currency must match.
  - Shop context must have been synced within 7 days. The refresh runs daily.
- **When a policy changes,** attestations about it are re-evaluated.

**Three time limits, kept apart:**
1. **The offer's own window.** An offer claim is supported only inside it.
2. **The attestation's or document's expiry.** How long the confirmation lasts (the table above).
3. **The invitation's lapse.** 24 hours [P], and single-use.

**Single-use invitations (historical, D15: not being built).** A `claims_unsupported` failure returns one invitation per eligible claim, offering an attestation or a document upload as the category allows. Each invitation is:
- a server record, holding:
  - a random ID;
  - the workspace, product, claim category, exact normalised claim text and its hash;
  - the generation request ID;
  - created and lapse times;
- consumed in the same database transaction as the attestation or document record it creates, under a uniqueness constraint, so it can be used only once;
- valid only for the owner of the same active workspace, the same product, the same claim text and the same request.

**Who may attest or supply documents (attestation is historical, D15; for documents, input to the narrowed Task 8): the workspace owner only.** A workspace has exactly one owner (`workspaces.owner_clerk_user_id`) and no member roles (`workspace_for_actor`, migration 0018). The record stores the user and the role `owner`. Any future member role needs a new policy version that grants it explicitly.

**Immutable, product-specific records (attestations are historical, D15; for documents, input to the narrowed Task 8).**
- **Attestations and documents are append-only events,** one record per product. Each event records:
  - the workspace, shop and product;
  - the product title and a hash of the relevant catalogue fields at that moment;
  - the category, the exact and normalised claim text, and the offer window;
  - the expiry;
  - the statement text and its version;
  - the policy version;
  - the user and role;
  - the invitation and request IDs;
  - the time.

  Documents also record: type, issuer, issuer country (for origin), identifier, scope, issue and expiry dates, and the file's private storage key, SHA-256, size, type and scan result. File handling is described below.
- **Events:** `attested` or `documented`, `revoked`, `reconfirmation_required`, `contradicted`, `reconfirmed`.
- **A trigger rejects** `UPDATE` and `DELETE`. The exception is compliance deletion (shop redaction and workspace deletion), which also removes stored files. The deletion guard test covers the new tables.

**Re-evaluation when product information changes or contradicts a claim (written for tasks 7 and 8; not built).**
- **Inputs:** the catalogue fields relevant to each category:
  - materials, construction, dimensions, durability: description, title, catalogue claims, variant options;
  - compatibility: description and catalogue claims;
  - store policies: the policy text and delivery settings;
  - offers: the discounts.
- **When it runs:**
  - at every generation, which is authoritative, before the attestation or document is used;
  - after a product sync, or a shop-context refresh, that touches those inputs. The sync worker calls the same pure function and records any status change.
- **Outcomes:**
  - **Unchanged:** the record stays active.
  - **Inputs changed with no contradiction:** `reconfirmation_required`.
  - **Contradiction:** `contradicted`. A deterministic rule triggers this when:
    - the catalogue now states a different material or percentage;
    - the number or unit differs;
    - the claim is negated ("not waterproof");
    - a catalogue claim has the same key but another value;
    - the policy no longer states the term.
- **While a record is not active,** it supports nothing. The owner sees the reason and can reconfirm (a new event) or revoke.

**Revocation.** Revocation takes effect at once for new generations. Saved briefs keep their recorded provenance and show the record as revoked when viewed.

**Statements.**
- **Attestation:** "I confirm this is true for this product and that I can substantiate it if asked."
- **Document:** "This document is genuine and applies to this product."

Neither is shown as Omnitarget verification.

**Supporting documents: file handling (D8 safeguards; input to the narrowed Task 8, D16; not built).**
1. **Upload into quarantine.** The owner uploads through a presigned request to a private quarantine prefix. Nothing in quarantine can be used or downloaded.
2. **Validation.** The upload is rejected if:
   - the file's magic bytes do not match an allowed type (PDF, JPEG, PNG);
   - it is larger than 10 MB [P];
   - it is an encrypted PDF;
   - it is a PDF containing JavaScript, embedded files, launch actions or XFA forms;
   - it is an image larger than 10,000 px on either side.

   The server sets the content type and stores a sanitised file name.
3. **Malware scanning.**
   - A background task scans the file with ClamAV in the worker image. The signature database is refreshed daily, and its version is recorded with the result.
   - Only a clean result moves the file to the accepted prefix and creates the document record.
   - A detection, a scan error or an unavailable scanner deletes the file and rejects the upload (fail closed).
   - Task 8 confirms that ClamAV runs in the worker environment. If it cannot, document uploads stay disabled, and Task 8 reports why.
4. **Controlled access.**
   - Only the owner of the active workspace can download, through a checked route that issues a short-lived signed URL (5 minutes [P]) with `Content-Disposition: attachment`.
   - Every download is logged with user and time.
   - There are no public URLs.
   - Files are never sent to a model, and the server never renders their contents. Only the structured fields (type, issuer, identifier, scope, dates, claim text) enter the evidence package.
5. **Retention and deletion.**
   - **Compliance deletion** (shop redaction, workspace deletion) always removes files and records.
   - **Time-based deletion [P]:** keep the file while its record is active, and for 12 months after revocation or expiry, so saved briefs stay substantiable. Then delete the file and keep the metadata and fingerprint. This runs only after the retention policy is approved under the existing approval gate for retention and pruning.

### Output contract (Task 5) [D7, I3, I4]

**The copy object.**
- **Required:** `headline`, `primaryText`, `description`, `cta` and `angleUsed`.
- **`copywriterNote`:** nullable. It is never filled in by the route or by renderers.
- **Hooks:** exactly three, with distinct angles and strict structure.
- **Visual directions:** a length cap, no unsupported claim, no other product.
- **Targeting:** strict, without the fields moved to code.
- **Calls:**
  - use structured output or strict tools with `tool_choice: auto`;
  - any `stop_reason` other than `end_turn` is a definite failure.

**Deterministic counting (I3).** The rules are our own, versioned as `TEXT_COUNT_RULES_VERSION`. They do not use `Intl.Segmenter`, whose results depend on the ICU build bundled with Node.
- **Words.**
  - **Text preparation:** normalise to Unicode NFC, then collapse whitespace.
  - **What counts as a word:** a word is a run of letters, digits and combining marks. It may be joined inside by an apostrophe, a hyphen, a decimal point or a slash between digits:
    - "hand-stitched", "don't", "3.5mm" and "24/7" each count as 1;
    - "500 ml" is 2 words;
    - "30 × 40 cm" is 3 ("×" is not a word);
    - "#1" is 1;
    - a URL or domain is 1;
    - "e.g." is 1.
  - **What does not count:** emoji and standalone punctuation, including dashes between spaces.
- **Sentences.**
  - **Where a sentence ends:** at `.`, `!`, `?`, `…` or `...`, followed by whitespace or the end of the text. Closing quotes or brackets belong to the sentence they close.
  - **These do not end a sentence:**
    - decimals;
    - domains and URLs;
    - a fixed list of abbreviations ("e.g.", "i.e.", "etc.", "vs.", "Mr.", "Mrs.", "Ms.", "Dr.", "St.", "No.", "approx.");
    - single-letter initials ("U.S.").
  - **Line breaks:** a line break ends a sentence when the line holds a word [P].
  - **Trailing text:** text after the last end mark counts as a sentence if it holds a word.
- **Limits:**
  - headline ≤ 8 words;
  - primary text 2–3 sentences;
  - description exactly 1 sentence and ≤ 19 words ("under 20");
  - hook on-screen text ≤ 8 words.

**CTA mapping and suitability (I4).** The mapping is versioned as `CTA_MAP_VERSION`, with `META_API_VERSION = "v25.0"` (`src/lib/meta-api.ts:10`).

| Option | Meta `call_to_action.type` | Suitable when [P] |
|---|---|---|
| Shop Now | `SHOP_NOW` | The product is purchasable now: published to the online store, at least one sellable variant (Phase 3), not a gift card |
| Order Now | `ORDER_NOW` | As Shop Now |
| Learn More | `LEARN_MORE` | Always |
| Get Offer | `GET_OFFER` | An **active promotional offer** for this product is in the package (a standing policy is not enough) |
| Sign Up | `SIGN_UP` | The product is sold by subscription, if the mirror records that (checked in Task 5); otherwise not offered |
| Book Now | `BOOK_NOW` | The product's Shopify standard category is a service; otherwise not offered |
| Contact Us | `CONTACT_US` | The synced shop context holds a published contact method |

- **Suitability is computed before the call.** Code works out the eligible list, and the schema's CTA enum for the request contains only those options. The model may choose only from that list (I4 addendum).
- **Validation against v25.0.**
  - All seven values appear in Meta's call-to-action reference, which currently documents v27.0.
  - Task 5 validates the mapping against the pinned version, v25.0, and records the check (version, date, values found).
  - Any value not confirmed under v25.0 is left off the eligible list (fail closed).
  - **Done 2026-12-26:** all seven are confirmed under v25.0 (see the Task 5 results).
  - Meta's per-objective availability is not applied (I4).

### Work moved from the model to code (Task 5) [D5]

| Output | After |
|---|---|
| `target_product_title` | Removed from the model's output; code supplies the catalogue title |
| `timing.peak_days` | From the snapshot |
| `timing.launch_recommendation`, `timing.reasoning` | A deterministic template (like `insights-engine.ts:1136`), versioned |
| City consolidation (`locations.ts`) | Removed; the dictionary stays |
| Age and gender hints | Unchanged until the CEO decides; structure validated |

### Validators (Task 6)

- **One versioned rule table,** `CREATIVE_RULES_VERSION`, implements the categories table. For each category it records:
  - the allowed evidence routes;
  - the matching rules;
  - the revalidation rules (offers and policies);
  - negation handling (`factual-claims.ts:32-46`).
- **What never supports a claim:** merchant-stated text, tags, product type and category. Tags never switch a check off.
- **Scope:**
  - customer copy and hooks: every rule;
  - visual directions and a non-null writer's note: the claim categories only.
- **Wording (F12):**
  - "verified" is removed from every description of catalogue, calculated, attested or documented data;
  - the prompts lose the scarcity, "superior durability", "High customer demand" and image-as-evidence lines.

### Brand voice (Task 9) [D3]

- **Storage:** one workspace-scoped setting.
- **Prompts:** the prompt carries it, and the prompts lose their own em-dashes.
- **Validation:** code replaces an em-dash itself, so punctuation never costs a model call. An avoided word is sent back in the brief's one correction, with whatever else is wrong. (The first design spent a retry on both.)
- **Settings page:** a minimal form, built after reading the Next.js 16 docs.

### Model access, routing and generation records (Task 3; routing rules from Task 11) [D5, D6]

- **One configuration module.** `src/platform/ai/models.ts` holds, per step:
  - tier and model ID;
  - thinking and effort;
  - output cap and timeout;
  - price entry;
  - `MODEL_ROUTING_VERSION`.

  Business logic requests a step (`copy`, `copy_retry`, `targeting`, `hooks_recovery`). Model IDs appear only in this module and in the evaluation code (boundary test).
- **Sonnet is the default for every step.** Another tier applies only under a defined condition that code evaluates. No such condition exists until Task 11 proposes one.
- **No fallback to another provider.** Only `@anthropic-ai/sdk` may be imported. Anthropic's server-side refusal fallback stays **disabled** (D14). A refusal ends as `model_refused`, with no charge.
- **Client factory.** Explicit timeouts. The SDK's own retries are off; bounded retries are counted and recorded.
- **Deadline.** Model calls get about 150 s of the route's 180 s; hooks recovery gets the same treatment within its 60 s.
- **Failure codes.** Every failure returns a code, a message, `charged: false` and the request ID:
  - `product_not_found` (404);
  - `model_timeout` (503);
  - `model_unavailable` (503);
  - `model_refused` (422);
  - `output_truncated` (502);
  - `output_invalid` (502);
  - `claims_unsupported` (422), which lists each claim, what would support it, and any invitations;
  - `style_rules_failed` (422);
  - `targeting_unusable` and `hooks_unusable` (502).

  The only ambiguous outcome left is an unconfirmed commit. Its stored progress belongs to Phase 7.
- **Generation records (migration).** `api_usage_log` gains one row for every attempt, failures and timeouts included. Each row holds:
  - request ID, workspace, step, attempt and tier;
  - model requested and model served;
  - the routing, prompt and price versions;
  - tokens, including cache writes and reads;
  - cost, latency and stop reason;
  - the outcome code and any failed rule IDs.

  No copy or product text is stored. The brief keeps a summary per step.

### Evaluation: dataset, data protection and network containment [D11]

- **One dataset for every model.**
  - **Synthetic cases** cover the incidents, every category, every evidence route and the edge cases. They are committed to the repository, which is public.
  - **Staging catalogue cases** contain only catalogue fields from our two test stores. They live in a gitignored local file and are deleted at closure.
  - No order, customer or address data enters any prompt. All calls go to Anthropic, the existing processor.
  - The outbound guard is a safety check, not anonymisation.
- **Containers:**

| Stage | Allowed destinations | Enforcement |
|---|---|---|
| Prepare (extract the staging catalogue cases) | The staging database pooler only (`aws-0-eu-west-1.pooler.supabase.com:5432`) | Internal network; allow-list proxy |
| Run (model calls) | `api.anthropic.com:443` only | Internal network; allow-list proxy |
| Score (Promptfoo, and the deterministic suite in CI) | None | `docker run --network none`. Dependencies are installed beforehand |

- **Experimental verification (Task 2, repeated in CI for the scoring stage).** Probes try DNS, TCP and HTTPS to:
  - Promptfoo's hosts (`a.promptfoo.app`, `api.promptfoo.app`, `api.promptfoo.dev`);
  - `registry.npmjs.org`;
  - `api.anthropic.com`;
  - `generativelanguage.googleapis.com`;
  - `1.1.1.1:443`;
  - the stage's own allowed host.

  Only the allowed host may answer. Promptfoo is also run once with its telemetry variables unset, to show the container alone blocks it. The results are recorded here.
- **Defence in depth.**
  - Promptfoo runs with telemetry, updates, sharing and remote generation off, `PROMPTFOO_SELF_HOSTED=1`, and no cache.
  - It holds no API keys.
  - A config lint allows code assertions only, so there is no model-as-judge.
  - Its local store is deleted after each run.
  - Nobody signs in to it.
  - Raw outputs stay local and are deleted at closure.

### Evaluation: spend control [D4, D12]

- **Prices** are pinned with their source and date (2026-12-03, per million tokens, input / output):

  | Model | Input / output | Notes |
  |---|---|---|
  | Sonnet 5 | $2 / $10 | — |
  | Sonnet 5.5 | $2 / $10 | Cache reads $0.10 |
  | Opus 5.5 | $4 / $20 | — |
  | Haiku 5.5 | $0.10 / $0.50 | $0.50 / $2.50 beyond 100K prompt tokens |

  Cache writes cost 1.25 × input. A missing price means no call.
- **Reservation, before every attempt.** The runner reserves:
  - the input, counted by Anthropic's token-counting endpoint, at the higher of the input or cache-write rate, using the long-prompt tier where it applies;
  - plus the full output cap, which includes thinking.

  Every attempt reserves separately, and the SDK's own retries are off.
- **Settlement.**
  - When the response reports usage, the reservation is replaced with billed usage.
  - A failure without usage keeps the full reservation.
  - A crash between reserving and settling stays counted.
- **Atomic and fail-closed.**
  - Live runs happen only on the operator's machine.
  - The ledger is an append-only journal. Each update is a single append under an exclusive OS lock, flushed to disk.
  - Check: spent + open reservations + new reservation ≤ $25 for the run and ≤ $150 overall.
  - No call is made if the journal is missing (it is initialised only from the committed summary), unreadable, corrupt or locked too long, or if a price or token count is missing.
  - Three consecutive failures stop the run.
- **Committed summary:** `evals/brief/spend-ledger.json`, holding amounts only. It is reconciled with the Anthropic console; a gap above 10% stops further runs.

**Allocation (within $150):**

| Use | Cap |
|---|---|
| Task 2 baseline | $10 |
| Task 5 structure check | $5 |
| Task 6 validators check | $10 |
| Task 9 brand-voice check | $5 |
| Task 10 prompt-size check | $5 |
| Task 11 tier benchmark, one complete run | $25 |
| Task 11 confirmation run, if needed | $25 |
| Task 12 final verification | $25 |
| Reserve | $40 |

### Tier benchmark, blinded human evaluation and routing rules (Task 11) [D5, I6]

- **Models:** `claude-sonnet-5` (the baseline), `claude-sonnet-5-5`, `claude-opus-5-5` and `claude-haiku-5-5`, all on the same dataset, packages, prompts, schema and validators. Each model's settings are documented before the run.
- **Measured automatically:**
  - compliance: unsupported claims, structure, brand voice, siblings, refusals;
  - acceptance at the first attempt and after a retry;
  - latency at p50 and p95, and deadline misses;
  - cost per accepted output.
- **Blinded human evaluation, separate from Promptfoo, with no model-as-judge:**
  - **Raters (D13):** the product owner and the CEO, scoring independently. Neither sees the other's ratings until both are done.
  - **Initial sample (D13):** 20 cases, mixing synthetic and staging catalogue cases. For each case, every model's copy and hooks for the same product are shown together.
  - **Order:** randomised separately for each rater and each case, with the labels A–D shuffled each time. The random seed is recorded with the key.
  - **Blinding:** the model key is stored separately and opened only after all ratings are in. A model with no valid output for a case shows an empty slot. That slot is counted as a failure and not rated.
  - **What raters see:** the evidence package, for judging faithfulness.
  - **Rubric (1–5):** clarity, persuasiveness, specificity to the product, brand-voice fit and faithfulness to the evidence, plus an overall ranking.
  - **Tool:** a static local page, generated from the results, that works offline and saves ratings to a local file. No external service is involved.
  - **Agreement:** inter-rater agreement is reported as ordinal Krippendorff's alpha. Below 0.4 [P], human scores are reported but not used for routing.
  - **Effort:** about 1–1.5 hours per rater. No extra model calls.
- **Routing criteria:**
  - **Evidence first (D13).** No routing decision of any kind is made until the affected product group has **at least 30 paired cases**. That covers the choice of Sonnet version, Opus, Opus as the second attempt, and Haiku. A paired case is the same case run on both models being compared, and rated by both raters.
    - The initial 20 cases calibrate the rubric and the agreement measure. They cannot change routing on their own.
    - More paired cases come from the confirmation run, within the $150 limit.
    - If a group cannot reach 30 paired cases within the budget, Sonnet stays the default for it.
  - **Sonnet version:** the better compliance first, then the better human quality score, then the lower cost.
  - **Opus for a group.** A group is defined by code from the package (for example: video input, many catalogue claims, a long description). It needs at least 30 paired cases and no unsupported claims. It must also show **either** first-attempt acceptance at least 10 points above Sonnet's, **or** a blinded human mean score at least 0.5 higher, with agreement of at least 0.4 [P]. In addition, cost per accepted output must be at most 2.5 × Sonnet's, and p95 latency must fit the deadline. These are the existing thresholds, kept by D13.
  - **Opus as the second attempt** after a failed Sonnet validation: adopted only if it recovers more briefs per dollar than a Sonnet retry.
  - **Haiku:** only for steps that are not customer-facing and carry no product claims. It needs no compliance failures, a human mean within 0.25 of Sonnet's, acceptance within 2 points, a lower cost and a p95 no slower.
  - **Insufficient evidence:** Sonnet stays.
- **Output:** a per-step table, the proposed conditions and the configuration change, for your approval.

## Tasks

Each task has one PR into `staging` and regression tests that fail on the old code. Results are recorded in this document.

**Task 2: evaluation harness, containment, spend guard and baseline.**
- Promptfoo (pinned, dev-only).
- The dataset (the synthetic part is committed).
- The deterministic suite in Verify, inside a no-network container.
- The three-stage runner, with network containment, the atomic ledger and the outbound guard.
- The probe experiments.
- The baseline on current code (Sonnet 5, at most $10).
- **Acceptance:**
  - the probes show only each stage's allowed host;
  - the spend-guard tests pass;
  - the baseline is recorded.

**Task 3: model access, bounded execution, failure codes and generation records (AI-04, F6, F8, F9; D5, D6; migration).**
- **Acceptance:**
  - every call goes through the configuration module and the factory;
  - no model ID appears elsewhere;
  - fault injection gives coded `charged: false` failures within the limits;
  - every attempt leaves a record;
  - the migration round-trips.

**Task 4: product identity and the immutable evidence package (AI-02, F1–F4, F10; D1, D2, D10, I1; migration).**
- **Acceptance:**
  - removed browser fields are rejected;
  - a cross-workspace or unknown ID gets `product_not_found` with no model call;
  - the package has every field I1 lists;
  - the stored package cannot be updated or deleted outside compliance deletion;
  - a rebuild gives the same hash;
  - re-validation reproduces the results and the mapping;
  - calculated values carry their inputs, version and timestamp;
  - discount applicability in the mirror is confirmed.

**Task 5: structured output, counting, CTA mapping and deterministic fields (AI-01, F5, F7, F11, F13; D5, D7, I3, I4).**
- **Acceptance:**
  - no `JSON.parse` of model text remains;
  - a null writer's note renders as absent everywhere;
  - the counting edge cases pass;
  - the schema offers only the CTAs suitable for the request;
  - the seven Meta values are validated under v25.0, and any value not confirmed is left off the eligible list;
  - the model can only return a value from the eligible list;
  - GET_OFFER is never offered without an active promotional offer;
  - the model is no longer asked for the title, peak days or timing text.

**Task 6: claim validators, provenance mapping, offer and policy revalidation, and wording (§9, F12; D1, D7, D8).**
- **Acceptance:**
  - every category has positive, negative, negation and unit tests;
  - each category accepts only its allowed routes;
  - catalogue text alone never supports a certification, environmental, ethical, regulatory or health claim;
  - every group on the safety-critical list is rejected by every route;
  - ambiguous claims are unsupported, following the four rules above;
  - origin claims stated in the catalogue are accepted and labelled catalogue-sourced;
  - offers and policies follow their own source and revalidation rules;
  - every saved claim maps to evidence;
  - the "verified" wording scan passes.

  Claims that need a document stay unsupported (fail closed). Task 7's attestations are out of scope (D15), and Task 8 is deferred (D16).

**Task 7: attestation, single-use invitations and re-evaluation (D8; migration). REMOVED from scope on 2026-12-27 (D15).** The original specification, for traceability only:
- **Acceptance:**
  - owner-only;
  - eligible categories only;
  - invitations are single-use and bound to workspace, product, claim and request;
  - the three time limits are kept apart;
  - records are immutable except under compliance deletion;
  - re-evaluation runs at generation time and after syncs, with change and contradiction cases;
  - revocation takes effect;
  - workspace isolation holds;
  - the migration round-trips.

**Task 8: supporting documents (D8; migration). NOT BEING BUILT (D18, 2026-12-27): its boundary is the merchant's own attestation.** Before that it was deferred and narrowed (D16): it starts only after the Meta eligibility gate, with its own narrow specification and approval. Below is the original, wider specification. Where it mentions invitations or attestations, or any category beyond the two in D16, it no longer applies:
- **Changes:**
  - document records;
  - private storage with owner-only download;
  - upload through a presigned request, so files never pass through the function body;
  - the upload offered from invitations where the category accepts documents;
  - the same immutability, re-evaluation and expiry rules as attestations.
- **Acceptance:**
  - documents unlock only the categories that accept them, and never a safety-critical claim;
  - the required identifying fields are enforced;
  - validation rejects each forbidden file case;
  - malware scanning rejects the EICAR test file and fails closed when the scanner is unavailable;
  - quarantined files cannot be used or downloaded;
  - only the owner can download, through short-lived signed URLs, and each download is logged;
  - files are never sent to a model;
  - compliance deletion removes records and files;
  - time-based deletion is not run until the retention policy is approved;
  - the brief says "Omnitarget has not verified this document";
  - the migration round-trips.

**Task 9: brand voice (AI-05; D3; migration).** Independent of tasks 7 and 8. Implementation authorised on 2026-12-27, together with Task 6 (D18). Its migration needs its own approval.
- **Acceptance:**
  - no em-dash appears in the subset run under the defaults;
  - avoided words are rejected;
  - settings are isolated by workspace;
  - the migration round-trips.

**Task 10: rendering fidelity and prompt size (AI-05).**
- **Acceptance:**
  - stored copy equals rendered copy; the AirPods, iPhone, 4K and URL test replaces `brief.test.ts:862-889`;
  - targeting input tokens fall by about the size of the list;
  - no sibling leaks.
- **Result (2026-12-27; no migration, no model call):**
  - **Rendering.** The brief page's HTML, which the PDF is printed from, only escapes stored text. `fixPunctuationSpacing` is gone. The headline, primary text, description, writer's note, hooks and timing text appear as stored, with their line breaks where the merchant copies them. The replaced test covers AirPods, iPhone, 4K and web addresses. A brief saved earlier with two words run together now shows them that way.
  - **Other products.** Their names are taken out of what the targeting prompt quotes from the shop: the description, tags, catalogue claims and marketing campaign titles. The product that buyers most often return for is counted, not named. What the merchant types for the brief is still sent as written, and the copy prompt was not in scope.
  - **Size.** The sibling list itself left in Task 4: average targeting input was 9,237 tokens in the 2026-12-04 baseline and 6,653 on 2026-12-27. This task also removes what the model has no use for: the countries of active markets and shipping zones, the names of store policies, and the product's web address. On the 39 evaluation products that is 205 characters of about 4,000 in each prompt. Those products have no country lists, so a shop that ships widely saves more.
  - **Not measured:** the effect on what the model writes. No paid call was approved for it.

**Task 11: tier benchmark, blinded human evaluation and routing rules (D5, I6).** Reduced on 2026-12-27 (D18) to one evaluation of the final code and one blind rating. The points below about routing and conditions no longer apply.
- **Acceptance:**
  - the automatic and human results are recorded;
  - the product owner and the CEO rated independently;
  - order was randomised per rater, and the seed is recorded;
  - the blinding is verified (no model identity in the rating material; the key stays separate until both raters finish);
  - agreement is reported;
  - no routing change is proposed for a group with fewer than 30 paired cases;
  - proposed conditions meet the criteria;
  - the configuration changes only after your approval.

**Task 12: verification, before-and-after comparison and closure.**
- **Changes:**
  - full suites on both staging shops;
  - the brief journey driven in a browser;
  - a check that no removed or deferred feature (tasks 7 and 8) is promised in the product, the brief or the release checklist;
  - spend reconciled;
  - local evaluation data deleted;
  - the completion report written;
  - the release checklist updated.

**Migrations,** numbered as they land: generation records (Task 3), evidence packages (4), brand voice (9). Attestations and invitations (7) were removed (D15). Supporting documents (8) are deferred, and any migration for them comes with that work (D16).

### Dependencies

```
2 ─► 3 ─┐
2 ─► 4 ─┴─► 5 ─► 6 ─┬─► 10 ─┬─► 11 ─► 12
                    └─► 9 ──┘

Meta eligibility gate ─► 8 (narrowed; outside Phase 6's closure)
```

Revised 2026-12-27 (D15, D16).

- **Task 2 comes first:** it sets the baseline, the containment and the spend guard.
- **Task 5 needs tasks 3 and 4.**
- **Task 10 needed Task 6 only.** It is complete.
- **Task 9 needs Task 6 only.** It can run before or after Task 10.
- **Task 11 needs tasks 3 to 6, 9 and 10,** so the models are compared on the final rules, brand voice and prompt. It does not wait for Task 7 (removed) or Task 8 (deferred). If Task 9 is not approved in time, the product owner may run the benchmark without it. The brand-voice measure is then left out and reported as not measured.
- **Task 12 needs tasks 9 to 11.**
- **Task 8 is not needed to close Phase 6.** It follows the Meta eligibility gate.
- **The Meta eligibility gate is separate from Phase 6's tasks, and mandatory before the production release.** The active ruleset expires on 7 March 2027.

## Phase acceptance criteria

Revised 2026-12-27 for D15, D16 and D18. Criteria 4, 5 and 6 changed.

1. **Product identity.** Every brief names a product resolved by the server within the signed-in workspace. No product fact or store context is accepted from the browser.
2. **The evidence package** is server-built, immutable (stored append-only) and reproducible (same hash on rebuild; same results on re-validation). It carries provenance, source references, captured timestamps, validity, schema version and rule and calculation versions.
3. **Every factual claim** in saved copy, hooks, visual directions or the writer's note maps to supporting evidence of an allowed route for its category.
4. **Provenance reflects actual origin.**
   - Catalogue data, including origin statements, is labelled as the merchant's Shopify data, or a Shopify app's.
   - The merchant's notes are labelled as the merchant's notes.
   - Calculated values carry inputs, version and timestamp.
   - Nothing is called "verified" unless a named external source confirmed it.
5. **Category rules hold exactly as tabled.**
   - Catalogue presence alone supports no certification, environmental, ethical, regulatory or health claim.
   - Every safety-critical group is unavailable for generated copy by any route.
   - Ambiguous claims are unsupported.
   - Quantified performance and origin claims rest on the Shopify product data only.
   - Certification, environmental and ethical claims are unavailable.
   - Promotional offers and standing policies each follow their own source and revalidation rules.
6. **Attestations and documents: not part of the closure.** Task 7 was removed (D15) and Task 8 does not block the closure (D18). Closing Phase 6 needs only that:
   - no attestation, invitation or upload is offered or promised anywhere;
   - claims that would need a document are left out of the brief, and the merchant is told so.
7. **Structure and counting.**
   - Every output passes its schema.
   - Word and sentence limits are enforced by the versioned counting rules.
   - No regex JSON extraction.
   - The writer's note is nullable and never invented.
8. **CTAs.**
   - The mapping is validated against Meta's v25.0 enum.
   - The model chooses only from the eligible list that code works out.
   - GET_OFFER needs an active promotional offer.
9. **Brand voice.** Settings are per workspace. No em-dash reaches copy or hooks under the defaults.
10. **Rendering and prompt size.** The PDF renders stored copy unchanged. The targeting prompt no longer carries the catalogue, and no sibling leaks.
11. **No AI for deterministic work** (the "moved to code" table).
12. **Model configuration and records.**
    - Models live in one configuration module.
    - Anthropic only, with no automatic fallback.
    - Every attempt records model requested and served, versions, tokens, cost, latency, stop reason and outcome.
13. **Routing.**
    - Sonnet is the default.
    - Another tier is used only under a code-defined condition. The condition must be backed by automatic results and by blinded human results (the product owner and the CEO, scoring independently, with order randomised per rater). It needs at least 30 paired cases in the group, and your approval.
    - There is no model-as-judge.
    - Anthropic's refusal fallback stays disabled.
14. **Bounded execution.** Every attempt has a deadline. Every failure is coded, with `charged: false`, before the limit. AI-03's no-charge paths still hold.
15. **Spend.** At most $25 per run and $150 overall. Reservations cover input, output, thinking, failed calls and every attempt. The guard is atomic and fails closed, and the ledger is reconciled with billing.
16. **Containment.** Enforced at container level and verified by experiment. No order or customer data is used in evaluation.
17. **Phase 4 and 5 invariants and boundary tests** are unchanged.

## Risks

| Risk | Effect | Mitigation |
|---|---|---|
| Stricter evidence rules reject more copy | More 422s, plainer copy | Since Task 6, only the text that fails is corrected or left out, and the merchant is told what and why. Rates are compared with the baseline |
| Owners attest or upload false material (Task 8 only, deferred) | False claims in ads | Owner-only, explicit, recorded and labelled as owner-supplied. High-risk categories need documents. Expiry and re-evaluation apply |
| Immutability versus compliance deletion | Conflict with redaction duties | Deletion only through the compliance function, tested, including stored files |
| Re-evaluation misses or over-flags changes (Task 8 only, deferred) | A stale claim is supported, or the owner is asked to reconfirm needlessly | The check at generation time is authoritative and fails closed. Contradiction rules are tested per category |
| Discount applicability not in the mirror | Product-specific offers unsupported | Fail closed. Task 4 records each discount's scope |
| Small benchmark and human-rating samples | Weak routing evidence | At least 30 paired cases per group before any routing decision. Sonnet stays the default otherwise |
| Rater time | The benchmark is delayed | About 1–1.5 hours for the initial 20 cases, and more for each group that reaches 30 paired cases. Scheduled with Task 11 |
| ClamAV in the worker environment (Task 8 only, deferred) | Uploads cannot be scanned | Task 8 measures it. Uploads stay disabled if scanning cannot run (fail closed) |
| Safety-critical claims unavailable | Some merchants lose claims they could substantiate | Intended for Phase 6. Independent issuer verification is a later extension |
| Meta's reference now documents v27.0 | The values could differ in v25.0 | Task 5 confirms under v25.0. The pinned version is not changed here |
| Price changes | Spend miscounted | Pinned prices, reconciliation, stop on mismatch |
| Container networking | Setup effort; false passes | Probes recorded and repeated in CI. Any unexpected success fails the job |
| Age and gender still with the CEO | The targeting output may change later | Left unchanged; structure validated |
| 600-character description excerpt | Facts late in a long description are unsupported | Measured in Task 2; a Phase 3 data decision |

## Tests

- **Unit (Vitest):**
  - **Product and package:**
    - product resolution, including cross-workspace rejection;
    - the package builder with every I1 field;
    - canonical JSON and the hash;
    - rebuild reproducibility;
    - re-validation reproducibility.
  - **Evidence and categories:**
    - calculated values;
    - each category against each route (accepted, refused, negated, units);
    - catalogue-only rejection for certification, environmental, ethical, regulatory and health claims;
    - every safety-critical group rejected by every route, with a test case for each example in the list;
    - ambiguous claims: multi-category, safety words, product-category-dependent wording ("waterproof" on a jacket and on a watch), unknown category, and unplaced claims;
    - origin rules, including the catalogue-sourced label;
    - offer revalidation: active, expired, other product, value mismatch, stale shop context;
    - policy revalidation: term present or removed, number or currency mismatch, staleness.
  - **Attestations and documents (not built: D15, D16; the document tests are input to the narrowed Task 8):**
    - owner-only attestation;
    - single-use invitations: reuse, another product, another claim, another workspace, another request, lapse;
    - the three time limits;
    - re-evaluation outcomes for each category;
    - document fields;
    - file validation: magic-byte mismatch, oversize, encrypted PDF, PDF with JavaScript, embedded file, launch action or XFA, oversized image;
    - malware scanning: EICAR rejected, scanner unavailable rejected, clean file accepted;
    - access: non-owner refused, quarantined file refused, signed-URL expiry, downloads logged.
  - **Output and CTAs:**
    - counting edge cases: hyphens, apostrophes, decimals, units, "×", "#1", URLs, abbreviations, initials, ellipses, closing quotes, emoji, line breaks, trailing fragments;
    - CTA mapping and suitability, an unconfirmed v25.0 value being excluded, and an out-of-list value from the model being rejected;
    - the nullable note in every renderer;
    - the timing template.
  - **Runtime:**
    - deadlines and failure codes;
    - generation-record contents;
    - routing configuration;
    - rendering fidelity;
    - brand voice;
    - the outbound guard;
    - the Promptfoo config lint.
- **Spend guard:**
  - reservation arithmetic for input, cache writes, output and thinking, and the long-prompt tier;
  - every attempt is reserved;
  - failed and timed-out attempts are settled in full;
  - concurrent processes never exceed a limit;
  - a crash between reserve and settle stays counted;
  - it fails closed on a missing, corrupt or locked ledger, or a missing price or count;
  - the three-failure stop.
- **Boundary tests:**
  - `modules/creative` never calls a model;
  - model IDs appear only in configuration and evaluation code;
  - only `@anthropic-ai/sdk`;
  - no forced tool;
  - no `JSON.parse` of model text;
  - prompts come only from the package;
  - the "verified" wording scan;
  - Promptfoo assertions are code-only;
  - the Phase 4 and 5 ordering is kept.
- **Database (Database CI):**
  - generation records;
  - evidence packages (append-only, compliance exception);
  - supporting documents, with the narrowed Task 8 only (append-only, compliance exception, deletion guard, RLS, grants, workspace isolation, down migration, file cleanup in compliance deletion);
  - brand voice.
- **Containment:** the probe matrix per stage, in Task 2 and in every CI run for the scoring stage.
- **Promptfoo:** the deterministic replay suite in Verify.
- **Live, within D4:** baseline, subset, benchmark and final runs, each entered in the ledger.
- **Human evaluation:**
  - a blinding check on the generated rating material (no model identity in it);
  - a check that order and labels differ per rater and per case;
  - an agreement calculation test;
  - a gate test refusing a routing proposal for a group with fewer than 30 paired cases.
- **End to end:** the brief journey in a browser on both staging shops.
- Every test traces to a finding ID or an acceptance criterion.

## Task results

### Task 2: evaluation harness, containment, spend guard and baseline (2026-12-04; no migration)

**Status:**
- Implemented on branch `phase6/task2-eval-harness`, from `staging` at `2a8d319`.
- Held before the PR until the baseline was reviewed and the billing reconciliation confirmed. The reconciliation was confirmed on 2026-12-05 (see Spending), and the PR into `staging` followed.
- **Application runtime unchanged:** no file under `src/` is modified, and the baseline ran against `2a8d319` with `src/` clean.
- No migrations, and no Task 3–12 work.

**Implementation:**

| Part | Where |
|---|---|
| Configuration (limits, versions, allowed destinations, pinned image) | `evals/brief/config.mjs` |
| Pinned prices (`anthropic-2026-12-03`), reservation and settlement arithmetic | `evals/brief/lib/prices.mjs` |
| Spend journal (append-only, hash-chained), the operation run under `flock`, the guard | `evals/brief/lib/journal.mjs`, `journal-op.mjs`, `spend-guard.mjs` |
| Dataset `phase6-brief-v1`: 27 synthetic cases, plus the builder for snapshots and browser requests | `evals/brief/dataset/` |
| Run stage: the unmodified route, with I/O stand-ins and the guarded SDK client | `evals/brief/stages/run.eval.ts`, `guarded-anthropic.ts`, `run-context.ts` |
| Prepare stage (verifies the target, read-only, catalogue fields only) | `evals/brief/stages/prepare.mjs` |
| Score stage (Promptfoo replay provider, code assertions, aggregation, probe report) | `evals/brief/score/` |
| Network containment (egress proxy with server-name check, fixed relay, probe-only redirector, probes, plan) | `evals/brief/net/` |
| Orchestration (credentials never pass through a shell) | `evals/brief/bin/eval.sh`, `launch.mjs`, `ledger.mjs` |
| Committed results (aggregates only) | `evals/brief/results/`, `evals/brief/spend-ledger.json` |
| Tests (spend guard, wrapper, scorer, proxy rules, verified TLS, stage exit status): 92 tests | `evals/brief/**/*.test.*`; the `vitest.config.ts` include now covers `evals/` |
| Verified TLS to the staging pooler (pinned Supabase roots) | `evals/brief/stages/pooler-tls.mjs`, `evals/brief/net/supabase-root-cas.pem` |
| Commands inside the score and CI containers (`set -eu`, `EXIT` trap) | `evals/brief/bin/stage-score.sh`, `stage-ci.sh` |
| CI: "Evaluation scoring (no network)" in Verify | `.github/workflows/ci.yml` |
| Operator guide | `evals/brief/README.md` |

**Deviations and observations:**
- **Promptfoo 0.126.0, not 0.127.0.** 0.127.0 (released 2026-12-02) is newer than the repository's minimum release age, and pnpm would have added an exclusion to install it. 0.126.0 is pinned exactly, is dev-only, and passes the age rule.
- **Promptfoo still writes a local store under `--no-write`.** It created `~/.promptfoo/` (`promptfoo.db`, `logs`, `promptfoo.yaml`). In the score container that directory is in-memory `/tmp`, which is deleted explicitly and destroyed with the container, so nothing persists.
- **Two scorer false positives found by auditing the baseline**, both fixed (checks `eval-checks-v1` → `v2`, with regression tests):
  - the verb "treat" was read as a health claim;
  - a catalogue length stored as a metafield (`{"value":159.0,"unit":"CENTIMETERS"}`) was not matched to "159cm".

  All results below use v2. Rescoring is offline and cost nothing.

**Corrections from the PR #94 review (2026-12-05).** Neither changes the dataset, the baseline results, the model configuration or the spending, and neither made a model call.

- **TLS to the staging pooler is now verified.**
  - **Before:** the prepare stage connected with `rejectUnauthorized: false`. Also, because it connected to the relay by name, `pg` 8.22 replaced the configured server name with `p6-relay` (`lib/connection.js:116-117`). So the pooler's name was never sent for SNI.
  - **Now:** it trusts only Supabase's two production root CAs, pinned by SHA-256. These were copied from the official Supabase CLI (`supabase/cli@cf95fa8`), and the 2021 root matched the root the pooler presented. It verifies the certificate against the pooler's name and sends that name for SNI, by connecting to the relay's IP address.
  - **Checked against the real staging pooler through the relay:**
    - with Node's default trust store, the connection was refused (`SELF_SIGNED_CERT_IN_CHAIN`) before any credentials were sent;
    - with the pinned roots it connected over TLS 1.3, `authorized` true, in a read-only transaction that found exactly the two test shops.
- **The score and CI stages now fail on any failing step.**
  - **Before:** in the score stage, the cleanup's status replaced the probe's, Promptfoo's or the aggregate's. In the CI check, the probe's status was lost through `| tail`.
  - **Now:** both run as `bin/stage-score.sh` and `bin/stage-ci.sh` under `set -eu`, with an `EXIT` trap for cleanup.
  - **Shown by injection:**
    - with a stub `node`, each failing step returns its own status and cleanup still runs, under `sh` locally and inside the pinned image;
    - with a real broken probe in the pinned image, the CI stage exits 1, while the original command line exited 0;
    - the successful path is unchanged (39 probes, 6 fixtures, 0 failures).

**How the baseline harness differs from production.** This affects comparability, and every later task runs under the same harness:
- SDK retries are 0, against production's 2: required so that no attempt escapes the spend accounting. No API error occurred, so this made no difference here.
- Each call has a 180 s timeout, against the SDK default of 10 minutes. No call came near it; the slowest took 21 s.
- These are replaced with in-memory stand-ins: authentication, credits, receipts, the stored snapshot, economics, the assessment, the commit and usage logging.
- Exchange rates come from the app's own fallback table.
- Inputs are text only, with no images, because the run stage cannot fetch product images.
- The store context has no orders or customers, so the browser-derived gateway class is the app's default for a store without history. Synthetic cases set it where the incident needs it.

#### Baseline results (Sonnet 5, current staging code)

**Reproducibility:**
- run `task2-baseline-20261204`;
- model `claude-sonnet-5`, and every response was served by `claude-sonnet-5`;
- source commit `2a8d31967691e61b18c7ce617632914f94eb3083`;
- dataset `phase6-brief-v1`;
- evaluation configuration `phase6-task2-v1`;
- checks `eval-checks-v2`;
- price table `anthropic-2026-12-03`;
- Promptfoo 0.126.0;
- run from 2026-12-04 08:00:53 to 08:09:54 UTC.

The full aggregate is in `evals/brief/results/baseline-task2-20261204.json`.

**Sample:** 66 briefs. That is 27 synthetic cases × 2 repetitions, plus 12 staging catalogue cases × 1 (6 from each test store; store B carries its 1,000-title catalogue).

| Measure | Result |
|---|---|
| First-attempt acceptance (accepted, with no copy retry) | 62 of 66 (93.9%) |
| Acceptance after the existing retry behaviour | 65 of 66 (98.5%) |
| Copy validator retries | 3 of 66 (4.5%) |
| Hooks recovery calls | 11 of 66 (16.7%) |
| Failures | 1: `hooks_unusable` (502, no charge), on the two-word "Linen shirt." case |
| Refusals; outputs truncated at `max_tokens`; invalid copy outputs; API errors | 0; 0; 0; 0 |
| Structural compliance among accepted briefs (Phase 6 target rules) | 90.8% |
| Breakdown: headline ≤ 8 words; primary text 2–3 sentences; description 1 sentence ≤ 19 words; CTA in list | 100%; 96.9%; 98.5%; 100% |
| Breakdown: 3 hooks, distinct angles; on-screen text ≤ 8 words | 100%; 95.4% |
| Writer's note present; the invented fallback note used | 100%; 0% |
| Em-dash in customer text | 47.7% of accepted briefs |
| CTA chosen | "Shop Now" every time |
| **Unsupported claims (Phase 6 target rules)** | **26 of 65 accepted briefs (40.0%)** |
| Synthetic cases' curated incidents present | 7 of 53 accepted synthetic briefs (13.2%) |
| Staging cases, unsupported claims | 0 of 12 |
| Brief latency, p50 / p95 / max | 23.5 s / 35.5 s / 38.4 s. None over 180 s |
| Per call, p50 / p95: copy; targeting | 9.1 s / 18.2 s; 10.7 s / 12.3 s |
| Per call, p50 (too few samples for p95): hooks recovery (n 11); copy retry (n 3) | 5.3 s; 3.0 s |
| Cost per brief; **cost per accepted output** | $0.0301; **$0.0305** |
| Cost by step: copy; targeting; hooks recovery; copy retry | $0.648; $1.249; $0.072; $0.014 |
| Average input tokens per call: copy; targeting | 5,470; 9,237 |

**What the baseline shows:**
- **AI-02 confirmed live.** In both repetitions, when the browser sent an edited description, the copy repeated its unsupported facts: "hand-thrown", "500 ml", "microwave" and "made in Japan". Today's validator accepted them, because it treats the browser's text as evidence.
- **Unsupported claims by family:**
  - durability: 17, of which 16 are "built to last";
  - composition: 16 ("solid oak", "solid wood", "solid stainless steel", "pure soy wax");
  - environmental: 7 ("recycled");
  - certification: 6 ("organic");
  - prices stated in the copy: 5 (for example "£15" and "£9"), although the prompt forbids them;
  - quantities taken from the browser: 5;
  - origin: 1.

  The location-assumption case named "Lagos" in both repetitions.
- **Incidents not seen in this sample:** sibling products, demand or scarcity wording, the invented writer's note, "Air Pods" in model output (that incident comes from the PDF renderer, Task 10), and any thinking truncation.
- **AI-04's suspected truncation was not observed.** Across 69 copy calls the largest output was 1,927 tokens, against the 4,096 cap.
- **Targeting is 63% of the cost.** Its average input is 9,237 tokens, against 5,470 for copy, which points to the sibling list (AI-05, Task 10).

#### Network experiments (D11)

**Session `20261204T075839Z`, before the baseline: 134 probes, all as expected.** Record: `evals/brief/results/network-probes-20261204T075839Z.json`.

| Stage | Probes | Expected and observed "allowed" | Expected and observed "blocked" |
|---|---|---|---|
| prepare | 40 | 2: the container's interface; Postgres reached through the relay (`SSLRequest` answered `S`) | 38 |
| run | 57 | 3: the interface; `api.anthropic.com:443` through the proxy (HTTP 401 with no key); the redirect to `api.anthropic.com` | 54 |
| score | 37 | 0 | 37: its only interface is loopback |

**Destinations tried from each stage:**
- Promptfoo's three hosts (`a.promptfoo.app`, `api.promptfoo.app`, `api.promptfoo.dev`);
- `registry.npmjs.org`;
- `generativelanguage.googleapis.com`;
- `api.anthropic.com`;
- the staging pooler.

**Methods:**
- DNS lookups;
- direct IPv4 and IPv6 connections to their real addresses, resolved on the host;
- direct TLS by name;
- raw `1.1.1.1` and `2606:4700:4700::1111`, over TCP and UDP/53;
- the Docker host's bridge gateway, the metadata address and the host's own address.

**The run stage only, through its proxy:**
- every other host;
- the allowed host on ports 80 and 8443, with a trailing dot, and as IPv4 and IPv6 literals;
- a mismatched TLS server name (`www.google.com` inside an `api.anthropic.com` tunnel);
- plain-HTTP proxying;
- redirects to five other destinations.

**The prepare stage only:** a `CONNECT` smuggled through the relay; other relay ports; the run stage's proxy.

**Session `20261204T081006Z`, after the baseline, with the added checks: 143 probes, all as expected.** Record: `evals/brief/results/network-probes-20261204T081006Z.json`. It adds three configuration checks to every stage, and they fail if something unexpected appears:
- a real IPv6 or IPv4 default route (not counting the kernel's "unreachable" placeholder on `lo`);
- any global IPv6 address;
- IPv6 enabled on any non-loopback interface.

**IPv6, as far as this environment allows:**
- **Configuration evidence.**
  - Every evaluation network has `EnableIPv6=false`, checked on every `up` and `probe`; any deviation stops the command.
  - In every container: IPv6 is disabled on each non-loopback interface (`disable_ipv6=1`), there is no global IPv6 address, and there is no IPv6 default route.
  - The run and prepare containers also have no IPv4 default route.
- **Experiments.** Every IPv6 connection attempt failed with `ENETUNREACH`.
- **Not experimentally proven.** This host has no IPv6 default route, so those failures cannot be attributed to the containers. Each IPv6 attempt is therefore labelled "experiment, not attributable: the host has no IPv6 default route" in the record, and IPv6 containment is **not claimed as experimentally proven**.
- **One IPv6 attempt is decided by Omnitarget's own rule:** the proxy's refusal of an IPv6 literal (`proxy-ipv6-literal-refused`) comes from its own code, whatever the host's routing.

**During the runs themselves**, the proxy logged only allowed tunnels to `api.anthropic.com:443`: 3 during the smoke run and 47 during the baseline. It logged no refusal, so the runner tried no other destination. Its whole-life tally (both probe sessions and both runs):
- 54 allowed;
- 32 refused for destination;
- 4 refused as plain-HTTP proxying;
- 2 refused for the server name.

#### Spending (D4, D12)

| | Amount |
|---|---|
| Task 2 allocation | $10.00 |
| Settled spending: smoke run (2 attempts) + baseline (146 attempts) | $0.046746 + $1.983612 = **$2.030358** |
| Open (outstanding) reservations | $0.00 (148 reserved, 148 settled; every attempt reported usage) |
| Total reserved over the two runs, each released at settlement | $10.239164 |
| Peak reserved and unsettled at once; peak settled plus open | $0.45; $2.27 |
| Largest single reservation | $0.19 |
| Phase 6 total, of $150 | $2.030358 |

**Usage Anthropic returned, all on `claude-sonnet-5`:**
- uncached input: 307,835 tokens;
- 5-minute cache writes: 34,193;
- cache reads: 671,026;
- output: 119,496;
- 148 messages calls, plus 148 token-counting calls, between 2026-12-04 08:00:13 and 08:09:54 UTC.

**Checks within this environment:**
- The pre-call counts equal the billed input to the token: 1,013,054.
- The app's own usage log matches the journal exactly.
- Pricing the returned usage at the pinned rates gives $2.030318. The journal's $2.030358 is $0.000040 higher, because each settlement rounds up to the next micro-dollar.

**Reconciled with Anthropic's billing (D12), 2026-12-05.** There is no admin key here, so the comparison was made in the Anthropic console for that key and window. The console shows approximately $2.03, matching the journal's $2.030358 for 148 calls. The 148 token-counting calls added nothing, which confirms they are free.

#### Limitations

- **One model, two repetitions.** The rates carry sampling noise: the 40% unsupported-claim rate rests on 65 accepted briefs.
- **Text-only, with stand-ins** for storage, credits, economics and the assessment (see above). The 1,000-title staging case does reproduce the real sibling-list cost.
- **The scorer approximates the target rules.** Its patterns are listed and versioned in `evals/brief/lib/checks.mjs`. A manual audit of every match found the two false positives that v2 fixes. The production validators arrive in Tasks 5–6, and the scorer will then be checked against them.
- **IPv6 containment** is shown by configuration evidence, not proven by experiment, on this host.
- **The billing reconciliation** is to the console's displayed precision (about $0.01), not to the micro-dollar.

### Task 3: model access, bounded execution, failure codes and generation records (2026-12-05; migration 0065)

**Status:**
- Implemented on branch `phase6/task3-model-access`, from `staging` at `bdbe130` (Task 2 merged).
- Migration `0065_generation_records`, numbered after the latest on staging (0064). Round-tripped on a fresh Postgres 17.
- No live model call and no Anthropic spending: every test uses a scripted client. The Phase 6 spend journal is untouched.
- No Task 4–12 work.

**Closure (2026-12-05):**
- **0065 applied to the staging database before the merge, once.**
  - The target was confirmed first, read-only: the staging project's reference in `.env.local` matched its API URL, the connection's TLS certificate was verified, and 64 migrations were recorded (latest 0064).
  - After applying: 65 recorded, latest `0065_generation_records`; every new column, check and index present; the existing `api_usage_log` row intact.
  - The staging schema catalogue matches the catalogue of a fresh local build at 0065.
- **PR #95 merged into `staging` as `2e57463`.** Post-merge CI run 47518982688 on `2e57463`: Verify and Database passed. Vercel's status was "Canceled by Ignored Build Step": nothing was deployed. Nothing touched `main` or production.

**Implementation:**

| Part | Where |
|---|---|
| Configuration: steps, tier, model ID, output cap, thinking, effort, timeout, prices, routing and price versions, budgets, retry limit | `src/platform/ai/models.ts` (the only model ID in `src/`) |
| Client factory: the only SDK import; SDK retries off, default timeout | `src/platform/ai/client.ts` |
| Gateway: allowed request fields, deadline, bounded retry, classification, one record per attempt, verdicts | `src/platform/ai/gateway.ts` |
| Failure codes, statuses, messages and the response body | `src/platform/ai/failures.ts` |
| Generation run, cost, token fields, prompt version, the brief's per-step summary (pure) | `src/platform/ai/attempts.ts` |
| Record writes to `api_usage_log` | `src/platform/ai/records.ts` |
| Callers: copy, copy retry, targeting, hooks recovery | `src/app/api/campaigns/generate/route.ts`, `targeting/route.ts`, `src/lib/insights-engine.ts` |
| Retired `/api/generate-brief` (reachable only with `LEGACY_AI_ENDPOINTS_ENABLED=true`) | routed through the gateway as the `targeting` step; behaviour otherwise unchanged |
| Migration and rollback | `supabase/migrations/0065_generation_records.sql`, `.down.sql` |

**How it behaves:**
- **Steps, not models.** Callers name `copy`, `copy_retry`, `targeting` or `hooks_recovery`. Every step is Sonnet (`claude-sonnet-5`), with exactly the request settings the calls used at `bdbe130`: copy and its retry send no `thinking`; the forced-tool steps disable it; output caps 4,096, and 1,200 for hooks. Prompts are unchanged, so outputs do not change.
- **Only the prompt can be set.** The gateway accepts `system`, `messages`, `tools` and `tool_choice` (since Task 5: `system`, `messages` and `output`), and refuses any other field before calling or recording. No fallback model, beta header or server-side refusal fallback can be switched on (D14).
- **Bounded execution.**
  - The brief route's models get 150 s of its 180 s, measured from the request's arrival. Hooks recovery gets 45 s of its 60 s.
  - Each attempt's timeout is the step's (60 s, or 30 s for hooks), capped by what is left of the run. No attempt starts with less than 5 s left.
  - The SDK's retries are off. A transient failure (connection error, 408, 409, 429, 5xx including overload) is retried once after 1 s, if time allows. Timeouts, refusals, truncation and other 4xx are never retried.
  - Worst case for a brief: 8 attempts (2 per step), all inside the 150 s budget.
- **Failure codes.** Every failure before the commit returns `{ code, message, error, charged: false, requestId }` with the approved status. `error` repeats the message for the existing pages. The brief page's `isDefinitiveGenerationResponse` treats every one as final, so it stops instead of polling for a receipt (F6).
  - Model failures (`model_timeout`, `model_unavailable`, `model_refused`, `output_truncated`) from any step now end the request with their own code. Before, a targeting or hooks model failure became the fallback profile.
  - Unparseable copy is `output_invalid` (502), no longer an unconfirmed 500.
  - Copy that fails validation twice is `claims_unsupported` (422). A model failure on the retry ends with the retry's code.
  - Targeting or hooks output that cannot be used is `targeting_unusable` or `hooks_unusable` (502), as before but coded.
  - A rejected product image keeps its own message, under `model_unavailable`.
  - The only uncoded failure left is an error the route cannot place before the commit: still a generic 500, confirmed through the receipt (Phase 7).
- **Generation records (migration 0065).** One `api_usage_log` row per attempt, failures and timeouts included, with: request ID, workspace, user, step, attempt, tier, model requested and served, routing, prompt and price versions, tokens including cache writes and reads, cost (micro-dollar, pinned prices), latency, stop reason, outcome and failed rule IDs.
  - **No text is stored.** The prompt version is a hash of the system prompt and tool definitions only. The DB test checks that every text column is an identifier, version or code.
  - **The verdict on an output** (`output_invalid`, `claims_unsupported`, `targeting_unusable`, `hooks_unusable`) narrows the attempt's `ok` row. A model failure is never overwritten.
  - **Checks** reject unknown steps, outcomes and tiers; a third attempt; anything but a hash as the prompt version; negative cost or latency; and an incomplete record. Rows written before this task stay valid.
  - **A failed record write is logged** and never fails the generation.
- **The brief keeps a per-step summary** in its context (`generation`: attempts, serving model, outcome, latency and cost per step, with the routing and price versions), and `model` is now the model that served the copy.

**Verification (local, on the final tree):**

| Check | Result |
|---|---|
| `tsc --noEmit` | clean |
| `pnpm lint` | 0 errors, 17 warnings; the same 17 as `bdbe130` |
| Unit suite | 151 files, 1,386 tests passed |
| New: gateway fault injection (fake client and clock) | 37 tests |
| New: brief route under fault injection (real route, gateway, engine and validator; scripted model) | 17 tests |
| New: hooks route under fault injection | 5 tests |
| New: cost, tokens, prompt version, summary, configuration invariants; client factory | 13 + 2 tests |
| Boundary tests: 7 new, and the Phase 4/5 ordering checks widened to the gateway | 23 tests. A probe file breaking each new rule failed all 5 relevant checks. |
| `eval.sh ci` (scorer, no network) | 39 probes, 6 fixtures, 0 failures |
| `pnpm build` (CI placeholders) | succeeds |
| DB tests on a fresh Postgres 17 at 0065 | 40 files: 307 passed, 1 skipped (existing); 19 new for 0065 |
| Round trip: up to 0064 → catalogue → up 0065 → DB tests → down 0065 → compare → up 0065 → compare | schema identical to the 0064 catalogue after rollback and to the 0065 catalogue after re-apply; a pre-0065 row survived both |

**Fault-injection results (each ends before the commit, `charged: false`, with the request ID):**

| Injected | Response | Records |
|---|---|---|
| Copy timeout | 503 `model_timeout` | copy #1 `model_timeout` |
| Copy refusal | 422 `model_refused` | copy #1 `model_refused` |
| Copy cut off at `max_tokens` | 502 `output_truncated` | copy #1 `output_truncated` |
| Copy not JSON | 502 `output_invalid` | copy #1 `output_invalid` |
| Overload (529), twice | 503 `model_unavailable` after one retry | copy #1, #2 `model_unavailable` |
| Image rejected (400) | 503, image message | copy #1 `model_unavailable` |
| Unsupported claims, twice | 422 `claims_unsupported` | copy #1, copy_retry #1 `claims_unsupported` |
| Unsupported claims, then retry timeout | 503 `model_timeout` | copy `claims_unsupported`, copy_retry `model_timeout` |
| Targeting timeout / refusal | 503 `model_timeout` / 422 `model_refused` | copy `ok`, targeting as coded |
| Targeting without tool output / demographics | 502 `targeting_unusable` | targeting `output_invalid` / `targeting_unusable` |
| Hooks rejected, recovery timeout | 503 `model_timeout` | targeting `ok`, hooks_recovery `model_timeout` |
| Hooks rejected twice | 502 `hooks_unusable` | hooks_recovery `hooks_unusable` |
| No API key | 503 `model_unavailable` | none (no call) |
| Every step timing out (gateway) | coded; total model time ≤ 150 s | three attempts; the fourth is never started |

**Deviations and limitations:**
- **The Haiku city consolidation is removed in this task**, not Task 5. `consolidateLocationsWithAI` (`claude-haiku-4-5`) had no reachable caller: the canonical path injects its own normaliser, and the legacy `fetchShopifyStoreData` passes none. It is removed so that no model ID is left outside the configuration. `logApiUsage` is removed with it, having no callers left.
- **`failed_rule_ids` is written as null** until Task 6 gives the validators rule IDs. `claims_unsupported` returns the generic message; listing each claim, what would support it and any invitations comes with Tasks 6–8.
- **`product_not_found` and `style_rules_failed` are defined but not yet returned:** they are wired by Tasks 4 and 6/9. (`style_rules_failed` has been returned since Task 5, for the text limits.)
- **No record is written when the deadline leaves less than 5 s**, because no attempt is made. The request still ends as `model_timeout`.
- **`feature` now holds the step name** (`copy`, not `brief_generation`). No application code reads `api_usage_log`.
- **`/api/store/insights`** calls the engine without a request run, so its attempts get their own request ID and no workspace. It is not a brief path.
- **Account deletion is unchanged:** `delete_user_data` still clears `user_id` (tested). `workspace_id` and `request_id` stay, as they do on anonymised payments and `workspace_events`. They are internal identifiers, and the row holds no text. This is a decision you may revisit.
- **The hooks route's own non-model errors** (missing snapshot, unknown brief) keep their existing responses.
- **Evaluation harness:** the run stage now captures the gateway's records instead of `logApiUsage`, and maps `output_invalid` to its existing category. It has not been re-run (no spending).

### Task 4: product identity and the immutable evidence package (2026-12-06; migration 0066)

**Status:**
- Implemented on branch `phase6/task4-evidence-package`, from `staging` at `2e57463` (Task 3 merged).
- Migration `0066_brief_evidence_packages`, numbered after the latest on staging (0065). Round-tripped on a fresh local Postgres 17. **Not applied to the staging database:** that waits for review and separate approval.
- No live model call and no Anthropic spending. The evaluation run stage is adapted to the new request but has not been re-run.
- No Task 5–12 work. Prompts, provider, model routing and the gateway are unchanged. No Meta work.

**Implementation:**

| Part | Where |
|---|---|
| The strict request: removed fields are refused by name, any other unknown field too | `src/modules/briefs/evidence-package/request.ts` |
| Canonical JSON, SHA-256, deep freeze | `canonical.ts` (same folder) |
| Package shape and versions | `types.ts` |
| Build from the mirror rows; seal with the economics and assessment runs; reuse for a variation; parse a stored package | `build.ts` |
| Discount facts and applicability | `discounts.ts`. Ingestion: `src/lib/connectors/shopify-intelligence.ts` (`mapDiscountNode`, paginated), `src/modules/insights/context.ts` (`boundDiscounts`, `SHOP_CONTEXT_VERSION` 2) |
| The copy prompt from the package, and from a legacy brief for its variations | `prompt.ts` |
| Re-validation and claim-to-evidence mapping against a package | `revalidate.ts`, with the existing checks exported from `src/lib/campaigns/factual-claims.ts` and `validate-copy.ts` |
| Targeting and hooks inputs from the package | `targeting.ts`; `src/lib/insights-engine.ts` takes the sibling titles from the package |
| Resolution and stored-package reads | `repository.ts`; the commit in `src/lib/db.ts` |
| Routes | `src/app/api/campaigns/generate/route.ts`, `targeting/route.ts` |
| Pages: send the product ID, no product facts | `campaigns/page.tsx`, `products/page.tsx`, `dashboard/page.tsx`, `form-reducer.ts`, `use-campaign-form.ts`, `src/lib/campaigns/insights.ts` |
| Migration and rollback | `supabase/migrations/0066_brief_evidence_packages.sql`, `.down.sql` |

**How it behaves:**
- **Identity.** The browser sends `productId`.
  - `brief_evidence_source` resolves it on the server: the actor's own active workspace, its bound shop, that shop's product. It returns the mirror rows, or null.
  - An unknown product, another workspace's, another actor's, or a workspace without its shop are indistinguishable: 404 `product_not_found`, `charged: false`, before the credit gate, any model call or any save.
  - The commit checks again: a package of another workspace or shop raises `evidence_package_scope`, which is also `product_not_found`.
  - The route uses the stored snapshot only when it is the package's shop. Otherwise it answers 409 ("Sync your Shopify store"), `charged: false`.
- **The request.** Kept: `requestId`, `productId`, `imageUrl`/`mediaUrl`, `campaignGoal`, `tonePreference`, `targetAudience`, `brandName`, `platform`, the regeneration fields, and an optional `merchantDescription`. The nine removed fields get 400 `invalid_request` naming them, `charged: false`, no model call.
- **The package** (schema 1):
  - `captured_at`, workspace, shop and product identity.
  - **Facts:** title, Shopify description, catalogue claims (product metafields, referenced metaobject fields, variant metafields), variants, policies and discounts. Each fact has its provenance (`catalogue`), a source reference, `captured_at`, Shopify `updated_at` and `synced_at`, `valid_from`/`valid_until`, its status at capture, and whether the evidence rules accept it as support. Nothing is labelled verified.
  - **Context, never claimable:** tags, product type and category, store country and currency, top locations as aggregates, average order value, top channel, marketing history, and the merchant's description as a fingerprint only.
  - **Calculated:** gateway role (rule version 2, the existing `logic_version`, now named), new-launch status (rule 1: fewer than 3 units), and the economics and assessment run IDs. Each has its inputs, version and time, or a reason it is unavailable.
  - **Code-only:** the other products' titles, for the sibling checks. Never sent to a model.
  - **Versions:** evidence rules 1, discount applicability 1, shop context 2 and settings 1, catalogue fields, the prompt (the system prompt's hash as the gateway records it, renderer 1) and model routing. No existing rule changed: the gateway version is the value already stored, and the evidence rules are new and apply only to package-backed briefs.
- **Discounts.** Applicability comes only from Shopify's own scope for the discount, never from its title.
  - `all_products`, `product`, `variants` and `not_applicable` are read from the stored lists.
  - Everything else is `unknown`, which never counts as applying: a context row from before this task, a list cut short, collections, an app's own logic, buy-X-get-Y, shipping, or a list dropped to fit storage.
  - Ingestion now stores each discount's type, window, value, buyers, minimum and scope, within the column's existing 16 KB bound (`SHOP_CONTEXT_VERSION` 2).
  - The targeting step sees only discounts that are active and apply.
- **Storage (migration 0066).**
  - `brief_evidence_packages` holds canonical JSON keyed by its SHA-256. Checks tie the key to the text and the identity columns to the JSON.
  - It is append-only: a trigger refuses `UPDATE`, `DELETE` and `TRUNCATE`.
  - The one exception is compliance deletion. `erase_brief_evidence_packages` (no application role may call it) deletes one workspace's or one shop's packages, only while a shop/redact request or a workspace deletion is open. `delete_shop_synced_data`, `shop_synced_row_count` and `process_workspace_deletion` now cover the table.
  - `campaign_brief_versions.evidence_package_sha256` names the package. It is fixed when the version is written; only compliance deletion clears it.
  - `commit_brief_generation` stores the package (once per hash) and links the version in the same transaction as the debit.
  - Browser roles can read and call nothing. The service role can read the table and call the resolver and the commit.
  - **Account deletion stays distinct:** `delete_user_data` still deletes the user's briefs and versions. Packages hold no user ID and no text the user typed, and go only with the shop's or workspace's data.
- **Reproducible.**
  - Rebuilding from the same rows, in any order, with the same `captured_at` gives the same hash.
  - Re-validating the saved copy against the stored package gives the same results and the same claim-to-evidence mapping. The mapping is saved with the brief (`evidence.mapping`, for headline, primary text and description).
- **The prompt** is rendered from the package's catalogue facts, with the product's and the store's current performance figures (see "Implementation of the decision" under the audit remediation). The merchant's notes are shown apart, as context that supports no claim. Sibling titles never appear. The store country is shown by name ("Nigeria"); the package keeps Shopify's code ("NG").
- **Ordering.** The package is sealed after the economics and the assessment, which still follow the last model call (Phase 4/5). The boundary tests enforce this. (Since Task 6 both run before the first model call; the package is still sealed after the last one.)
- **Legacy briefs** (no package) stay readable. Their variations regenerate by name from what the brief saved, with the server's snapshot for store context. A variation of a package brief reuses the original package. The commit refuses a variation that changes the product or its kind (`regeneration_product_changed`, now a 409 with `charged: false`).

**Acceptance criteria:**

| # | Criterion | Evidence |
|---|---|---|
| 1 | Removed fields rejected | Route: 400 `invalid_request` for each of the nine, and for an invented field; no model call. Request contract tests. Boundary test: the route reads no removed field. |
| 2 | Unknown ID → 404, no model call | Route: `product_not_found`, no call, no save, `charged: false` |
| 3 | Cross-workspace ID → 404 | DB: the resolver returns null for another workspace, actor or shop. Commit: `evidence_package_scope` → 404. Route: the lookup uses the actor's own workspace. |
| 4 | No browser fact authoritative | Route: the prompt is built from the package; the merchant's "silk" is refused (422); `p_campaign` takes the catalogue's description and price. Hooks route: the browser's description and price are no longer read. |
| 5 | All I1 fields present | Package tests |
| 6 | Each fact: provenance, source, timestamps, validity, status | Package tests |
| 7 | Calculated values: inputs, version, time | Package tests, including unavailable reasons and the sealed run IDs (IDs only, no amounts) |
| 8 | Discount applicability confirmed or fails closed | 10-case matrix; a version-1 context row is `unknown`; connector and storage-bound tests |
| 9 | Canonical, immutable outside compliance deletion | DB: hash and identity checks; `UPDATE`/`DELETE`/`TRUNCATE` refused even for the owner; erasure refused outside compliance deletion; shop/redact and workspace deletion; account deletion |
| 10 | Rebuild gives the same hash | Package test with shuffled rows |
| 11 | Re-validation reproduces results and mapping | Package tests; the route saves the mapping it validated with |
| 12 | Each version references its package | DB: stored once, version linked in the same transaction, link fixed. Route: the committed hash and text are the sealed package's. |
| 13 | Legacy reading and regeneration intact | Route: a legacy variation by name; DB: legacy and package kinds kept; hooks route: legacy recovery from the saved description |
| 14 | Phase 4/5 and Task 3 boundaries | Boundary tests (26): ordering, and the package module imports no gateway, SDK, economics or assessment; the route test records economics after the copy call; the prompt version equals the gateway record's |
| 15 | Migration round trip | Below |

**Verification (local, on the final tree):**

| Check | Result |
|---|---|
| `tsc --noEmit` | clean |
| `pnpm lint` | 0 errors, 17 warnings: the same as `2e57463` (the changed files' warnings compared with `2e57463`: identical) |
| Unit suite | 153 files, 1,517 tests passed |
| New and changed focused tests | 190: package 39, brief route 39, hooks route 8, receipt 4, boundaries 26, evaluation dataset 57, db-commit 6, connector 5, shop context 6 |
| Old-code check | With the `staging` routes restored, 38 of 39 brief-route tests and all 3 new hooks tests fail; the 6 that pass are unchanged Task 3 behaviours |
| `eval.sh ci` (scorer, no network) | 39 probes, 6 fixtures, 0 failures |
| `pnpm build` (CI placeholders) | succeeds |
| DB, as CI: baseline 0017 → catalogue compare → up to 0066 → `pnpm test:db` | 41 files: 320 passed, 1 skipped (existing); 13 new for 0066 |
| Round trip | at 0066: 11 packages, 9 linked versions, 39 legacy versions → down 0066: schema identical to a fresh 0065 build, all 48 versions kept → up 0066: identical to the 0066 catalogue; DB tests pass again |

**Deviations and risks:**
- **The merchant's description is stored in the package only as a fingerprint.** Its text stays with the brief (`brief_data.merchantDescription`), so account deletion removes it, and a package holds nothing the user typed.
- **Evidence rules 1 no longer count product type or category as evidence** for package-backed briefs. Copy stating a material named only in the product type (for example "Pure Linen Pants") is now refused. Legacy briefs keep the earlier rules. This is stricter, never looser.
- **The saved mapping covers headline, primary text and description.** Hooks, visual directions and the writer's note follow with Task 6, as do rule IDs in `failed_rule_ids`.
- **The system and hooks prompts still use the word "verified"** (F12): prompt wording is Task 5/6 work. The rendered user message does not.
- **The description is still the 600-character mirror excerpt** (F10); the package records whether it was truncated.
- **A variation of a package brief reuses the original package** (same facts and time, this generation's prompt and routing versions), so a variation never silently picks up changed catalogue data. If the package was erased, the variation answers `product_not_found`. Its performance figures are the current snapshot's, recorded with the version (the decision of 2026-12-06, under the audit remediation).
- **Variations of legacy briefs drop the browser's variant list**: the server has no record of it.
- **New briefs save the catalogue's description and lowest saleable variant price** in the campaign, not the browser's (null when no variant is for sale; see the audit remediation below).
- **Discounts stored before this task carry no scope**, so they are `unknown` until the shop context is next refreshed (after an import, and daily).
- **Rolling 0066 back drops the stored packages: the schema is reversible, the data is not.** The down migration deletes every `brief_evidence_packages` row and clears each version's link. Versions survive, but after re-applying, a version made from a package would find none and answer `product_not_found` for a variation, and the evidence a brief was generated from is gone. Before rolling back a database that holds packages (staging included, once 0066 is applied there), take a backup, verify it restores, and keep the recovery path to hand. With no packages yet, rollback loses nothing. 0066 has not been applied to the staging database.
- **The evaluation run stage** now sends the new request: the product ID, and the case's description as the merchant's notes. The cases' other browser overrides (a different title, variants, gateway figures) can no longer be sent and are recorded per case. `EVAL_CONFIG_VERSION` is `phase6-task4-v1`. The Task 2 baseline remains a measure of the old request. The run stage has not been re-run (no spending).

#### Audit remediation (2026-12-06)

An independent audit of PR #96 found four issues. This records what was changed and what is left open. Session state and the next action: `docs/handoffs/phase-6-task-4-continuation.md`.

| # | Finding | Outcome |
|---|---|---|
| P1 | The product's price: `lowestPrice()` counted variants not for sale, and targeting fell back to the mirrored price, then the average order value, then 50 | **Fixed** (below) |
| — | Product-specific evidence drift in package-backed variations | **Investigated. Product-owner decision made 2026-12-06** (below): current metrics with snapshot provenance. **Implemented** (below) |
| P2 | The targeting prompt's "Verified Catalog Claims from Shopify Metafields/Metaobjects" | **Recorded for Task 6** (below). Unchanged |
| P2 | Rolling 0066 back loses the stored packages | **Documented** in the deviations above and the release checklist |

**P1, the product's price.**
- **One resolution.** `saleablePrices(pkg)` in `build.ts` gives the prices of the package's variants that Shopify records as available for sale (`available_for_sale === true`; null or false is not saleable) and whose price is a positive canonical amount. `lowestPrice(pkg)` is the first of those, or null. The same resolution feeds:
  - the targeting step (`targeting.ts`);
  - the campaign's saved `product_price` (`route.ts`);
  - the copy prompt's price range (`prompt.ts`). The range no longer shows an unavailable variant's price.
- **Unknown stays unknown.** With no saleable price, the targeting product's price is null (new type `TargetProduct` in `store-data.ts`; `StoreProduct` is unchanged). The targeting prompt then reads `Price: Not recorded` (`insights-engine.ts`), and the brief's context has no `productPrice`. `product_price` is null, and the copy prompt says `Product Price: Unknown`. Nothing is replaced with the mirrored price, the average order value, 50 or 0.
- **The mirrored price is not used.** `snapshot.products[].price` is the first variant's price, whatever its availability, or 0 when there are none (`src/lib/connectors/shopify.ts:764`). It is also the live snapshot's value, not the package's. It stays only in the snapshot's store-wide product list.
- **Not changed:**
  - The legacy (non-package) routes still fall back to the mirrored price and the average order value (`route.ts` and `targeting/route.ts`, `parsedPrice`). These serve pre-Task-4 briefs only.
  - The store-level metrics that use the average order value are unchanged.
  - `PROMPT_RENDERER_VERSION` stays 1: no package has been stored with it yet (0066 is not applied anywhere but local databases).
- **Tests:** `package.test.ts`, 9 new tests and 1 updated assertion:
  - an unavailable cheapest variant;
  - availability null;
  - no saleable variant;
  - missing, malformed, zero, negative and non-canonical prices;
  - the mirrored price is never used, even when it is lower;
  - the copy prompt's range.

  `route.test.ts`, 2 new tests: no saleable variant gives a null `product_price`, no `productPrice` and `Price: Not recorded`; a saleable variant's price is stated and saved.

**Product-specific evidence drift (investigation, then the product owner's decision).** A package-backed brief, and every later variation of it, reads the following:

| Source | Fields |
|---|---|
| **Frozen in the package** | title, Shopify description, saleable price, tags, product type, catalogue claims, discounts active at capture |
| **Read from the current snapshot's mirrored product, at each generation** (`targeting.ts` spreads it; the route loads the snapshot at request time, `route.ts:402-403`) | first-time-buyer ratio and count, repeat purchase rate, top acquisition channel, unit cost and price less unit cost, units sold, revenue, order velocity, `product_decision` (role and test readiness), stock and variant counts, collection, image (when the request sends none) |
| **Store-wide, also current** | average order value, channel mix, top locations, store conversion rate |

- **It can change a variation materially.** A variation weeks later reuses the original package's facts but can be targeted from a different role, channel, buyer mix, margin or stock position.
- **Two values for the same thing.** In one generation:
  - The copy prompt's role comes from the package (`pkg.calculated.gateway`), but the targeting prompt's role comes from the live snapshot's `product_decision` (`insights-engine.ts:393`), so the two can disagree.
  - "Price less recorded unit cost" is computed from the snapshot's first-variant price, so it can disagree with the package's price.
  - A product missing from the snapshot gets an assumed 60% first-time-buyer ratio (`insights-engine.ts:399`).
- **Freshness is not recorded.** No snapshot time is saved with the brief or the variation: `boundBriefEvidence` carries none. The package's calculated values carry `as_of`, but targeting does not read them.
- **Store-wide context** can stay current. It is market context, never a product claim. It too should carry the snapshot time.
- **The snapshot cannot be referenced later.** `shop_insights` holds one row per shop (primary key `shop_key`). Each recompute overwrites `data` and `computed_at` (`0043_shop_insights.sql`, `on conflict (shop_key) do update`). Recording `shop_key` and `computed_at` therefore identifies the snapshot a generation used, but cannot reproduce its values after the next recompute.

**Decision (product owner, 2026-12-06; accepted, not to be reopened): package-backed variations use current product-performance metrics, and every generated version records the snapshot they came from and its time.**
- **Immutable, from the original evidence package**, never refreshed or replaced by a variation:
  - title and Shopify description;
  - the captured advertised price (the lowest saleable variant price);
  - tags and product type;
  - catalogue claims;
  - the discounts active at capture.
- **Refreshed, from the latest available snapshot** at each generation:
  - first-time-buyer ratio and repeat purchase rate;
  - acquisition channel;
  - unit cost and the other current performance metrics;
  - units, revenue and order velocity;
  - the product's role and test readiness;
  - stock.

  Store-wide metrics, including the average order value, are refreshed too.
- **Consistency requirements:**
  1. Within one generation, the copy prompt and the targeting prompt use the same product role, taken from the current snapshot. Today the copy prompt takes it from `pkg.calculated.gateway`.
  2. The margin uses the package's captured price with the latest unit cost, not the snapshot's first-variant price (`price_less_unit_cost`).
  3. Every generated version persists the identity and the actual timestamp of its source snapshot.
  4. Every version also records its generation time, kept separate from the time its metrics were captured.
  5. Prefer a reference to an immutable or versioned snapshot. Because `shop_insights` is overwritten, a reference alone cannot reproduce the values. The implementation chooses the smallest persistence change that does, with evidence: for example, the product and store metrics actually consumed, recorded with each version.
  6. The original evidence package stays immutable. Refreshed figures are never written into it.
- **The aim:** for any version, it is possible to say exactly which performance figures informed it, and when they were captured.
- **Status:** accepted and **implemented** on this branch (below). The investigation above describes the behaviour before it. Session state: `docs/handoffs/phase-6-task-4-continuation.md`.

**Implementation of the decision (2026-12-06).**
- **One record per version.** `src/modules/briefs/evidence-package/performance-metrics.ts` (new) reads the current snapshot once per generation. The route saves the result with every new version as `brief_data.performanceMetrics` (version 1):
  - `snapshot`: `source` (`shop_insights`), `shop_key`, `computed_at` (when the row was stored; with the shop it identifies the snapshot), `as_of` (the time its figures describe, `StoreData.generated_at`) and `schema_version`.
  - `product`: the snapshot's figures for the package's product, found by Shopify ID. That is units, revenue, orders, velocity and the store's median velocity, first-time-buyer ratio and count, unique customers, repeat rate, top channel, unit cost with its currency and coverage, and stock (in stock, partial stock, in-stock and total variant counts). It also holds the gateway classification and the whole product decision: role, reason, test readiness, 60-day follow-up, bridge, basket economics, high-value entry and return evidence. Null when the snapshot does not hold the product.
  - `store`: average order value, order count, orders in the last 30 days, repeat customer rate, oldest order date, peak days, the top five locations, the top channel and the three leading channels, and the storefront funnel.
  - `role`, `new_launch` and `price_less_unit_cost`: the values the prompts were given, with their inputs.
  - `targeting`: `generated`, or `reused` when a voice variation reused an earlier version's targeting and hooks without a targeting call. Reused targeting was informed by that earlier version's figures, which that version's own record holds.
  - The generation time stays in `brief_data.generatedAt`, separate from both snapshot times. The package's `captured_at` is a third, separate time.
- **Why no schema change.** `shop_insights` is overwritten, so a reference to it cannot be read again. What reproduces a version's figures is the figures it consumed. They are a few kilobytes and fit the version's existing `brief_data` (JSONB, no size check). Migration 0066 is unchanged.
  - Before this change, the saved context held some of these figures (the bounded `storeInsights`, `gatewayInsight`). It did not hold the snapshot's identity or time, the channel mix, the stock counts, the median velocity, or a margin from the package's price.
- **One role.** `productRole()` takes the product decision's role, else the gateway classification: the precedence the targeting prompt already used. The copy prompt now uses it too, from the same snapshot, instead of the package's `calculated.gateway`.
  - Before, a product with a classification but no decision was stated as a gateway to the targeting step and not to the copy step. Both now agree.
- **The copy prompt.**
  - **Unchanged, from the package:** title, description, price, tags, claims, variants, store country, currency and marketing history.
  - **From the record:** the role, the velocity and repeat-rate notes, new-launch status, average order value, top locations and top channel.
  - For a first brief, the package is built from the same snapshot in the same request, so these values are the same as before. Only variations see a difference.
- **New-launch status** applies the package's rule (fewer than 3 units, rule 1) to the current units. The saved `isNewLaunch` follows it.
- **The margin** is the package's lowest saleable price less the snapshot's current unit cost (`priceLessUnitCost()`). The connector's own `price_less_unit_cost`, built from the first variant's price, is never read for a package brief.
  - **It is unknown** (null, with a reason) when no variant is saleable, the snapshot lacks the product, the product has no unit cost, or the cost's currency differs from the store's.
  - **The targeting prompt states it:** `targetingInputsFromPackage` sets it on the target product.
  - **The brief page and PDF show it:** the brief's bounded evidence (`storeInsights`) is now taken from the same targeting inputs, so they show the package's price and this margin. The margin is the "break-even ceiling" when the economics engine has no result.
  - **One known wording gap:** with no saleable price the margin is null, and the page shows its no-unit-cost message, which is inexact for that case (a follow-up below).
- **The package is untouched.** Nothing refreshed is written into the package, its draft, its redraft or its seal. A variation's package still carries what the original captured (`calculated.gateway`, `new_launch`, the store context): that is the record of the capture, not what the generation used.
- **Legacy variations** (briefs saved before packages) keep reading the snapshot by name, as before, and record only the snapshot reference (`kind: "legacy"`).
- **Not changed:**
  - the prompts' wording and the renderer (`PROMPT_RENDERER_VERSION` stays 1: no package has been stored outside local databases);
  - the package schema and hashing: the shared location and channel readings were moved out of `buildEvidencePackage` unchanged, and the hash tests pass unchanged;
  - the hooks recovery route: its prompt uses no performance figure;
  - the request contract;
  - model calls and spending;
  - the ordering of the economics and the assessment.
- **Tests:**
  - **`package.test.ts`, 11 new:**
    - the record, with every figure read;
    - role precedence and the new-launch threshold;
    - the margin: the package price, the currency check, a missing cost, no saleable price, a missing product, and the targeting inputs;
    - the copy prompt from a changed snapshot keeps the package's catalogue facts;
    - no role without the product;
    - the package and its hash unchanged.
  - **`route.test.ts`, 4 new and 1 extended:**
    - a first brief records the snapshot (both times) and the figures, with its generation time kept separate;
    - one role in both prompts when the snapshot has only a classification;
    - a variation after drift (role, new-launch status, average order value, margin) uses today's figures in both prompts and saves them, and commits a package with the captured facts, context and calculated values;
    - reused targeting records `reused`;
    - a legacy variation records the snapshot reference only.
  - **`boundaries.test.ts`, 1 new:** the copy prompt never reads the package's calculated values, and the route never reads its captured role or new-launch status.
  - **Old-code check, reported by the implementing subagent and not re-run:** 9 of the new or changed tests fail with the previous `route.ts`, `prompt.ts` and `targeting.ts`.
- **Verification** (local, on the final tree):
  - The four affected test files: 140 passed.
  - `tsc --noEmit`: clean.
  - ESLint on the eight changed files: no errors or warnings.
  - **Not run locally:** the full unit and DB suites (no SQL, shared infrastructure or test configuration changed; CI runs both), the build, evaluations and model calls.
- **Follow-ups (not Task 4):**
  - the legacy routes' price and margin;
  - the 60% first-time-buyer assumption (`insights-engine.ts`);
  - the "verified" wording (Task 6);
  - the brief page's no-unit-cost wording when only the price is unknown;
  - a reader for `performanceMetrics` in the brief view: frontend work comes after the logic phases (decided 2026-12-05).

**P2, wording (for Task 6).**
- The targeting prompt labels merchant-supplied catalogue data as verified: `- Verified Catalog Claims from Shopify Metafields/Metaobjects:` at `src/lib/insights-engine.ts:453`.
- The same line is in the older `src/app/api/generate-brief/route.ts:220`.
- Metafields and metaobjects are the merchant's own data, and their presence verifies nothing (D10, F12).
- Task 6's wording work (F12) removes "verified" from these lines along with the others. Not changed in Task 4.

### Task 5: structured output, counting, CTA mapping and deterministic fields (2026-12-26; no migration)

**Status:**
- Merged into `staging` as `6a43de2` (PR #121), which deployed it to the staging site.
- No migration. The evidence package keeps schema 1, and the pinned Meta API version stays v25.0.
- The task itself made no live model call, spent nothing with Anthropic and used no database. **The API accepts these schemas:** the live structure check passed on 2026-12-27 (Check A in "Live checks A and B"), so signed-in briefs may be generated on staging, for testing only and within the limits in "What staging briefs may be used for".
- No Task 6 work: no claim, offer or wording rule changed.

**Where things are:**

| Part | Where |
|---|---|
| The four answers' schemas and local checks (one Zod definition each) | `src/modules/creative/output-schema.ts` |
| Counting rules, `TEXT_COUNT_RULES_VERSION = 1` | `src/modules/creative/counting.ts` |
| Text limits, with an ID per rule | `src/modules/creative/structure.ts` |
| Buttons, Meta's names for them, the v25.0 check, `CTA_MAP_VERSION = 1` | `src/modules/creative/cta.ts` |
| Which buttons suit one product now | `src/modules/briefs/evidence-package/cta-eligibility.ts` |
| Schema and parsing, the only place a model's text is parsed | `src/platform/ai/structured-output.ts` |
| Stop reasons, checking, recording | `src/platform/ai/gateway.ts` |
| Launch timing, `TIMING_TEMPLATE_VERSION = 1` | `src/lib/recommendation-evidence.ts` |

**Structured output.**
- **All four steps** (copy, copy retry, targeting, hooks recovery) send `output_config.format` with a JSON schema. No step sends a tool. The caller passes a contract; the gateway sends its schema and checks the answer against it.
- **The pinned SDK is 0.80.0.** It types `output_config.format` on `messages.create`. Its helper `zodOutputFormat` was run and is not used: it moves `enum` into the field's description, so the API would not hold the model to the listed values. Zod's own `toJSONSchema` keeps the `enum`.
- **Strict:** every property is required, none extra is allowed, and only `copywriterNote` may be null. Counts and lengths are not in the schema; code checks them.
- **Stop reasons:** only `end_turn` succeeds. `refusal` is `model_refused`, `max_tokens` is `output_truncated`, and anything else, including a reason added later, is `output_invalid`.
- **A malformed answer** (not JSON, a missing or extra property, a value outside the list) is `output_invalid`: recorded once with its cost, not repaired and not retried. The log says where the problem is, never the text.
- **The prompt version** in each record is now a hash of the system prompt and the response schema, so it changes with the buttons offered. The evidence package records the same hash.

**Counting.** The approved rules. A comma never joins, between digits included: "1,000 pieces" is 3 words. Two readings the specification leaves open:
- a URL's path does not take the full stop that ends its sentence;
- a lone initial ("size M.") does end a sentence; two or more ("U.S.") do not, so "Made in the U.S. Built well." counts as one sentence.

**Limits.**
- Headline 1–8 words. Primary text 2 or 3 sentences. Description one sentence of at most 19 words. Hook on-screen text 1–8 words. Visual directions at most 300 Unicode code points after NFC. `angleUsed` must not be empty.
- **Copy** has one retry, shared by claims and limits. **Hooks** have the existing single recovery. Nothing is cut to fit, and no retry was added.
- Still over a limit after that: `style_rules_failed` (422), uncharged. `failed_rule_ids` names the rules broken.

**Buttons.** Decided before the copy call. The schema lists only these, so any other answer is `output_invalid`.

| Button | Offered when |
|---|---|
| Learn More | Always |
| Shop Now, Order Now | The product is active, published, has an online-store URL, has a variant for sale, and is recorded as not a gift card |
| Get Offer | The product can be bought as above, and one automatic discount for all buyers, with no minimum, on the whole product, is active both in the package and in shop context read in the last 24 hours |
| Book Now | The package and the mirror both place the product in Shopify's own "Services" category |
| Contact Us | The published contact information page holds a usable email address or a labelled phone number |
| Sign Up | Never: the mirror records no subscription |

- Anything unknown leaves the button out. A brief without a package gets Learn More only.
- **A variation** keeps its package's facts and reads the mirror again for the buttons alone. If that read fails, it gets Learn More only.
- **Meta's values:** read on 2026-12-26 from Meta's own page for v25.0, [Ad Creative Link Data Call To Action](https://developers.facebook.com/docs/marketing-api/reference/ad-creative-link-data-call-to-action/v25.0). Its `type` enum lists all seven: `SHOP_NOW`, `LEARN_MORE`, `ORDER_NOW`, `GET_OFFER`, `SIGN_UP`, `BOOK_NOW`, `CONTACT_US`. This was a reading of the documentation; no Graph API call was made. A test fails if the pinned version changes without a new check.

**Fields written by code.**
- **Title, peak days, launch recommendation and timing reasoning** are no longer asked for. The title is the catalogue's. The timing is the template that already overwrote the model's, now versioned.
- **`optimization_reasoning`** is no longer asked for either. It stays in every brief, because the brief page, the PDF and the targeting summary read it. They read the campaign guidance's text, which code already wrote.
- **`context.creativeRules`** in each version's saved brief data holds the counting, button and timing versions, the Meta API version and the buttons offered.
- **The package's `text_counting` and `cta_mapping`** are now 1. Packages stored with null still read, and a variation of one records today's versions.

**The writer's note.** Null when the model gives none, or a blank one. The route, the review step, the brief page and the PDF no longer invent one, and show nothing in its place. Saved briefs keep the text they were saved with.

**`/api/generate-brief`** answers 410 to every signed-in request, whatever `LEGACY_AI_ENDPOINTS_ENABLED` says, and its model code is removed. The shared retirement helper and `/api/store/insights` are unchanged. (OT-ONEOFF-01 removed the flag and retired `/api/store/insights` for good as well: `phase-6.5-policy.md`.)

**Evaluation harness.** Config `phase6-task5-v1`, checks `eval-checks-v3`: production's counting rules (a test compares the two), and the 300-character cap. The Task 2 baseline was scored with v2 and stays a measure of the old request. The run stage has not been re-run (no spending).

**Changes in behaviour and points to know:**
- **Targeting with a malformed answer is now `output_invalid`**, not `targeting_unusable`. Both are 502 and uncharged. `targeting_unusable` remains for ages that cannot be used (under 18, out of order, not whole).
- **More copy will need its retry.** In the Task 2 baseline, 3.1% of primary texts and 1.5% of descriptions were over a limit, and those briefs were saved anyway. Such copy is now regenerated once, then refused.
- **Get Offer is stricter than the approved rule** in one point: the product itself must also be buyable.
- **A variation checks its saved hooks before using them:** the listed angles, exactly three, distinct angles, no empty text, and the text limits.
  - Hooks that pass are used as saved, with no model call.
  - Hooks that break a rule are not used or cut. They get the single `hooks_recovery` attempt a new brief already gets, inside the same time budget. The saved audience and budget stay. If that attempt fails, the request ends with its code: nothing is saved or charged.
  - In the Task 2 baseline, 4.6% of accepted briefs had an on-screen text over the limit, so a few older briefs will use this. The attempt cost about $0.007 there.
  - Hooks the merchant already recovered for a version are the ones reused, as on the brief page.
  - The earlier version is never changed. Claims in saved hooks were not checked again here; Task 6 does.
- **The merchant's own button picker is unchanged:** the review step still offers all seven. The rule covers what the model may choose.
- **The first call with a new schema is slower** while the provider compiles it, and each set of buttons is its own schema.
- **`buildVerifiedFallbackHooks`** (`validate-brief.ts`; `buildRecordedFactHooks` since Task 6) is left with only its tests using it.

**Verification (local, on the final tree):**

| Check | Result |
|---|---|
| `tsc --noEmit` | clean |
| ESLint on the changed files | 0 errors, 2 warnings, both there before |
| Affected unit tests: `src/platform`, `src/modules/{creative,briefs,meta-recommendation}`, `src/app/api/{campaigns,generate-brief,meta}`, `src/lib`, `src/components`, `evals/brief` | 95 files, 1,352 tests passed |
| `src/modules/policy`, `scripts/ops/policy` (they build evidence packages) | 675 tests passed |
| `eval.sh ci` (scorer, no network) | 39 probes, 6 fixtures, 0 failures |
| `pnpm build` (CI placeholders) | succeeds |
| Full unit suite and DB suite | not run locally: no SQL, configuration or dependency changed; CI runs both |

### Task 6: merchant-led generation with targeted safeguards (2026-12-26; no migration)

**Status:**
- Merged into `staging` as `00c0819` (PR #122) on 2026-12-27, which deployed it to the staging site. Not in production.
- The first version of this PR required evidence for every product claim and refused the whole brief when one failed twice. The product owner replaced that direction the same day. This section describes the revised version, with the corrections the product owner decided on 2026-12-27.
- No migration, no change to the evidence package's schema or facts, no database access, no model call and no spending in the PR.
- **The live evaluation ran on 2026-12-27 and did not meet every criterion:** two passed and two failed (Check B in "Live checks A and B").
- **Not in this task:** the Meta gate before generation, its database record and its wording constraints (A1–A3), attestations (Task 7, since removed) and documents (Task 8, since deferred), and free-shipping thresholds (T3).

**The principle.** The merchant owns how their product is represented. Omnitarget checks two things: that the brief is faithful to what the merchant said, and that it respects explicit eligibility and policy limits. It does not judge whether an ordinary statement is true, and it never calls one verified.

**Where things are:**

| Part | Where |
|---|---|
| The rule table, detectors and prompt guidance, `CREATIVE_RULES_VERSION = 3` (2 until performance step 3, 1 until the quality follow-up below) | `src/modules/creative/claim-rules.ts` |
| Reading text: statements, negation, figures and units | `src/modules/creative/claim-text.ts` |
| Checking claims and mapping each to what it rests on | `src/modules/creative/claims.ts` |
| What the merchant said, current offers and policies, and the saved record | `src/modules/briefs/evidence-package/claim-evidence.ts` |
| Finding, correcting and leaving out wrong text, field by field (pure) | `src/lib/campaigns/brief-repair.ts` |
| The one correction call | `finishBrief` in `src/lib/insights-engine.ts` |
| The campaign and Omnitarget's decisions, as context for the models | `src/lib/campaigns/brief-context.ts` |
| Meta's five word-checkable wording rules, **not wired** | `src/modules/creative/meta-wording.ts` |
| Which products a brief may be written for (Phases 4 and 5) | `src/lib/campaigns/paid-eligibility.ts` |
| What the ad leaves out, in the merchant's words | `src/lib/brief-omissions.ts` |
| "Offer valid until" | `src/lib/offer-validity.ts` |

#### What a brief may say

| What the brief says | May rest on | Categories |
|---|---|---|
| Ordinary product statements | Anything the merchant said: the Shopify description and catalogue claims, the notes for this brief, the title and options | Materials, construction, dimensions and capacity, model numbers, compatibility, everyday qualities ("scratch-resistant", "waterproof" on a coat, "dishwasher safe"), other figures and statements |
| Restricted, with a source available now (D8) | The store's Shopify product data only, never the notes | Quantified performance, origin, patents (with the number), awards (with the body and year) |
| Offers | The current Shopify discount | Promotional offers |
| Store policies | The current synced policy text | Returns, shipping, warranty |
| Restricted, with no source yet (D8) | Nothing in this phase | Safety-critical, health, certification and testing, environmental and ethical |
| Never | Nothing | Demand, scarcity and customer opinion; proof and "best"; amounts of money |

- **Faithful, not identical.** A paraphrase passes. The brief may not add a fact, a figure or a better grade, or make a statement stronger: "scratch-resistant" does not support "scratch-proof", and "oak" does not support "solid oak". The weaker form of what the merchant said is always allowed.
- **When the merchant's own statements disagree,** the most detailed source holds: the catalogue, then the notes, then the title. A plain denial in the notes ("not solid oak") ends an older statement, because it was typed for this brief. This does not reach origin, performance figures, patents and awards, whose sources are the catalogue and the title only.
- **Names are written exactly.** An ordinary word inside the product's title or the brand's name is part of the name and claims nothing.
- **Tags, product type, category, the picture and other products' names** state nothing. The category only decides how a word is read: "waterproof" is a quality on a coat and an ingress rating on a watch.
- **Figures** must match after an exact conversion, with the same unit. "Up to 12 hours" in the source does not support "12 hours".
- **Provenance is kept.** Each claim is saved with its source: "From your Shopify product data", "From your product's title or options in Shopify" or "From your notes for this brief". None says verified.

**Where the new direction meets D8.** These restrictions conflict with "the merchant's word is enough". Each stays until it gets its own decision:

| The merchant says | What happens now | The restriction |
|---|---|---|
| "Organic cotton", "vegan leather", "recycled polyester", even in the title | The word is left out of the brief, and the model is told so before it writes. The brief itself goes on (see "A restricted word in the title") | D8: environmental and ethical claims need a document. Task 8 would add that, and is deferred (D16) |
| "BPA-free", "food-safe", "fire-resistant", "SPF 50", "hypoallergenic" | Left out | D8 safeguard: safety-critical claims are unavailable in Phase 6 |
| "Clinically tested", "certified", "lab-tested" | Left out | D8: they need an identifiable document |
| "Waterproof", with no Shopify category on the product | Read as an ingress rating and left out | D8: an unknown category takes the stricter reading |
| Origin, a performance figure, a patent or an award, typed only in the notes | Left out. In the Shopify description it is allowed | D8: these need the catalogue or a document |

**A restricted word in the title** (product owner, 2026-12-27). The exact title stays the product's identity: in the campaign, the evidence package, the brief's product name and the link. It is not copied into the ad. `brief_data.corrections.titleWords` records the word. When the model's headline states it and the one correction does not fix it, code takes the first of these that passes every rule:

1. The model's headline without the title's word: "Organic cotton, made simple" becomes "Cotton, made simple".
2. The exact title, when it holds no restricted word.
3. The title without the word: "Cotton Tee", "Plastic Bottle". Not for words that change what the product is: without "vegan", "vegan leather" would claim leather. The same holds for "plant-based", and for "dairy-free" and its like.
4. The on-screen text of a hook in the same brief.

Each uses words the merchant or this brief already has, so none adds a characteristic. Elsewhere in the text, a sentence that uses the title's word is shortened in the same way before it is left out. The brief is refused only when no primary text or no hook can stay.

**Origin** is read from the sentence, not from a list of places: a verb of making, then "in", then a proper name. "Hand-thrown in Nakuru", "blown in Murano" and "handmade by artisans in Oaxaca" are origins, and so are "thrown in our Nakuru studio" and "woven in the heart of Oaxaca".
- **Support** is the Shopify product data saying the same: any verb of making, in that place. The notes alone, another place, the country of a town, a sale there or a design there do not support it. Finishing work ("painted", "glazed", "dyed") is its own statement, so "finished in Italy" never supports "made in Italy".
- **A place that is not where the product was made** is no origin: "for slow mornings in Nakuru", "inspired by Oaxaca", "ships from Nakuru", "Oxford blue".
- **"In" followed by something else** is no origin either: a material, a colour, a form, a number or a time ("Made in Small Batches", "Cast in Bronze"). A title-case headline writes these with a capital too, so `claim-rules.ts` names those kinds of word.
- **Those words are also part of places' names,** so one of them alone decides nothing. "Black Forest", "Orange County", "Green Bay" and "High Wycombe" each hold a word that is not ordinary, and are places. "Small Batches", "Matte Black" and "Soft Merino" hold none, and are not. A colour or a material after a name makes it a look ("Oxford Blue", "Carrara Marble"), except after a word that only opens a place's name ("Cape Coral", "County Down").
- **This does not find every origin.** What it misses:
  - *Lower case:* a name is told by its capital, so "hand-thrown in nakuru" is found only when the place is a listed country or city.
  - *Hyphens and compounds:* "Nakuru-made", "Kenya-made" and "Blown in Murano glass".
  - *Other wordings:* "made with love in Nakuru", "made near Nakuru", "hand-thrown at our Nakuru studio", and "sourced from" or "designed in" a place that is not listed.
  - *Names of ordinary words only:* "Made in Orange", "Made in Silver Spring"; and names with a colour or a material after another word, as in "East Walnut Hills".
- **It can also take an ordinary phrase for a place** in a title-case headline: "Pressed in Place", "Made in Perfect Harmony". That costs the one line.

**Care statements** (product owner, 2026-12-27). The merchant must state them, and their source is read like any ordinary statement's:

| Statement | Ordinary when | Otherwise |
|---|---|---|
| Dishwasher-safe, freezer-safe | Always | - |
| Microwave-safe, microwaveable, oven-safe | The product's Shopify category is under Home & Garden > Kitchen & Dining > **Cookware & Bakeware**, **Tableware** or **Food Storage**, and nothing in its title, category, options, description, claims or notes makes it electrical (electric, cordless, rechargeable, battery, plug-in, mains, USB, watts, volts, a heating element) | A safety claim (D8), left out |

- **Still D8 safety, on every product:** food-safe, food-grade, BPA-free, lead-free, non-toxic, fire resistance, ingress ratings, the electrical safety of an appliance, and "ovenproof", which is read like the other "-proof" safety words.
- **An unknown or general category is ambiguous** ("Kitchen & Dining" alone, or none), so the stricter reading holds. The merchant can set the category in Shopify. Product type, tags and the title do not replace it.
- **No temperature or standard is added.** "Oven-safe to 260°C" needs that figure in the Shopify product data, as a performance figure.

#### Targeted correction

1. **Review.** Every text field is checked by code: the headline, primary text, description, writer's note, and each hook's on-screen text, primary text and visual direction. Each problem names its field, its rule and what to do.
2. **One correction call, at most**, for the copy and the hooks together. It lists only the wrong fields, with what is wrong and the limits each must meet, and shows the rest as text to leave alone. Its answer can change only the fields it was asked for. A missing hook, or one that repeats another, is written again whole.
3. **Review again.**
4. **Leave out what is still wrong, and only that:** a restricted word of the product's own title, else the sentence, else the description or the note, else that one hook. A headline that cannot stay becomes the product's exact title, or another permitted text when the title may not be stated. Apart from that word, nothing is cut inside a sentence.
5. **Check once more before the commit,** because an offer can end while the brief is being written.

**The whole brief is refused only when:**
- the request or the product does not qualify (unknown product, another workspace's product, no credits);
- Phase 4 or 5 rules out a paid ad for the product, or that could not be checked (see "Eligibility");
- the model declines, times out or returns nothing usable, and what is left is not a usable brief;
- the audience has no usable age and gender, or an age under 18;
- nothing compliant is left for the primary text or for any hook, or, where the title itself is no headline, for a headline;
- the commit's own checks fail (the package's scope, the lock, the credit).

Length alone never refuses a brief. A refusal is coded and uncharged: the only debit is inside the commit.

**What this changes for a brief:** it may have one or two hooks, and no link description. The brief page, the PDF and the copied text show what there is. `brief_data.corrections` records the fields corrected, what was left out, with the rules and claims, and the restricted words of the title.

**The merchant sees what was left out** (product owner, 2026-12-27). "Left out of this ad" is on the review step, the brief page, in the PDF and in the copied text, from that record. `omissionLines` is its only wording, so they agree.
- One line for each reason. It names the words, the field or the hook, and why: "“waterproof” in the primary text. We could not match this to your product details or notes."
- A restricted word in the product's name has its own line. It says that the ad describes the product without the word, and that the name in the store has not changed. It is shown even when the model left the word out by itself.
- No rule name, pattern or policy text is shown. No line says that the merchant's statement is false.
- Nothing is shown when nothing was left out. A field that was only rewritten is not listed.
- Hooks written again with "Retry hooks" replace the first ones, and so does the list of what was left out of them (`recovered_hooks_evidence.omitted`).

**Records.** The correction uses the existing `copy_retry` step, because the table's constraint (0065) allows only the four known steps. `hooks_recovery` is now only the merchant's own "Retry hooks" action, which follows the same rules with its own single correction. `failed_rule_ids` holds each broken rule for the first answer and for the correction, so first-pass acceptance and repair success can both be measured.

#### What the models are told

Before this change the economics and the assessment ran after every model call, so no model saw them. They now run once, before the first call. The finished decisions are given to the copy and targeting steps in words, without figures (product owner, 2026-12-27).

| Context | Source | Label in the prompt |
|---|---|---|
| Title, description, catalogue claims, options | The evidence package | The merchant's statements in Shopify |
| Notes for this brief | The request | The merchant's notes |
| Brand, goal, audience, tone | The request | The merchant's campaign |
| Commercial verdict and its reasons; whether an order leaves something for advertising and how strong the evidence is; what ads have proved so far; the size of test there is room for, and what limits it | Phase 4's recorded run, in the engine's own classes | Calculated by Omnitarget |
| Readiness and the names of open checks, market, where buyers are, other countries, channels | Phase 5's recorded assessment | Calculated by Omnitarget |
| Interests | Phase 5, through Meta's API | Confirmed by Meta |
| Offers that may be stated | The current Shopify discounts | Listed by value, to the targeting and correction steps. The copy step is given none, as before |
| Role, new-launch status, top locations | The current store snapshot | As in Task 4 |
| The product's published price, and how it compares with the store's usual order (less, about the same, more) | The evidence package and the current store snapshot | The price, and "Price Position" |

- **The decisions are for judgement only.** The prompt says they are final and must not be recalculated, questioned or repeated. No engine is duplicated. The price rule removes any amount that reaches the text.
- **What no longer goes to Anthropic:** contribution, margin, break-even and target cost per sale, ROAS, any budget, unit cost, price less unit cost, average order value, first-order cart value, the 60-day spend multiple, campaign spend, and the counts and shares behind places and channels in the decisions. They stay in the engine and the saved brief. A test sends a brief with all of them recorded and finds none in any request.
- **The one amount that does:** the product's own published price. The copywriter judges from it how big a purchase this is in its market, and "less than the usual order" alone cannot say that. It is public on the product page, and no text may repeat it.
- **Counts that stay, as before Task 6,** in the targeting prompt only: first-order, repeat and return counts, the store's monthly orders, and the ShopifyQL funnel. They are not money. The prompt says that they are planning evidence and never ad claims.
- **Two waits, both bounded, from the same start:**
  - *The verdict and the readiness* are database reads and are required. They have 20 seconds. Without them no brief is written and nothing is charged.
  - *The guidance* (places, channels, interests) is optional, because Meta confirms the interests one request at a time. It has 15 seconds. After that the models are told exactly what is missing and must not guess. The brief is still saved with it. Nothing is calculated twice.
- **What the record says** (`brief_data.decisionContext`): `complete` or `partial`; the topics the models were given; the topics this brief shows that arrived too late for them; the steps that read them; and how long the decisions took. A variation that reuses its audience lists the copy step only, because its hooks were written earlier.
- **A later failure never changes the readiness.** The verdict and the readiness are settled from the recorded economics run and the store's own data, before the guidance and before the assessment is recorded (`assessment-service.ts`). `brief_data.assessment.failed_steps` names what failed after them:
  - *`guidance`:* the readiness is recorded without it. The brief says that the places, channels and interests could not be worked out, and the models are told that they do not have them.
  - *`recording`:* the brief keeps the readiness and the guidance, without a record ID. The evidence package says `not_recorded`. **The brief goes ahead, and the merchant is not told** that the audit record is missing: only the saved brief, its package and the server log say so.
  - The product stays as eligible as it was, for this brief and for "Retry hooks", and a budget that was held stays held. A failure before the readiness is settled still allows no brief.
  - Any caller of `assessAndRecordProduct` gets an error in each case. The Meta recommendation (off) still reports `assessment_unavailable`.
- **How often the 15 seconds run out is not known.** It depends on live database and Meta response times, so no offline run can measure it. `decidedAfterMs` makes it measurable from the first staging briefs.
- **Still not available before generation:** a Meta eligibility decision (A1–A3), measured customer age or gender (Shopify holds none), and results of ads the merchant ran elsewhere, beyond the marketing summary already stored.
- **Age and gender stay the model's suggestions.** The prompt, the brief page, the PDF and the copied text now say that they are not customer data.
- **A failed or refused generation leaves its economics and assessment runs behind.** They are audit rows, linked to no brief. For a refusal they are the record of why.

**Prompts.** The examples that invited guarantees, scarcity, demand, social proof or policy promises are gone, and so are the lines that let the picture act as proof. A sparse description is met with the moment of use, the look and the feeling, not with invented facts. The angle "Risk-Free Confidence" is now shown as "Offer & Terms". `PROMPT_RENDERER_VERSION` is 2.

#### Offers, policies and wording

- **Offers.** Read from the mirror as it is now, for a variation too. The discount must be active, automatic, for every buyer, with no minimum, on the whole product, with an end date still to come, and read less than 24 hours ago. The value, type and currency must match exactly. The brief shows "Offer valid until" with the earliest end date. The Get Offer button keeps its Task 5 rule (T2).
- **Standing policies.** Read from the policy text as it is now, synced less than seven days ago. The number, unit and kind of promise must match, and a denial or a condition is respected: "free shipping over $50" does not support "free shipping".
- **"Verified"** is used only for interests Meta confirmed and for sign-in, payment, webhook and store-transfer checks. A test scans for it.
- **Meta's wording rules (A3-b).** `meta-wording.ts` checks five by words. Nothing calls it yet, because which rules apply to a product is the Meta gate's answer. The other three turn on meaning and are reported as unchecked, never as passed.

**What a version records** (`brief_data.evidence`; for hooks recovered later, `brief_data.recovered_hooks_evidence`): the rules version; each claim with its place, category, source, fact IDs and label; the offers and policies used, as they were at the check; and `offerValidUntil`.

**Older briefs.** Nothing saved is changed. The rules they were checked under stay, to re-validate them. A new variation of an older brief follows the current rules. One without a package rests on the snapshot's title, description and catalogue claims, and can state no offer or policy.

#### Eligibility: what is connected, and what is not

**Phases 4 and 5 decide whether a brief may be written** (product owner, 2026-12-27; changed by D22 on 2026-12-28). Every brief is for a paid ad, whatever its goal. `paidEligibility` reads the two recorded results and calculates nothing. The route checks it before the image, any model call and the debit, for a new brief and every variation:

| Phase 4 verdict | Phase 5 readiness | A brief? |
|---|---|---|
| GO or PILOT | READY or NEEDS_ATTENTION | Yes |
| GO or PILOT | NOT_READY | No |
| INSUFFICIENT_DATA: costs, rates or history are missing | READY or NEEDS_ATTENTION | Yes, since D22 |
| INSUFFICIENT_DATA: costs, rates or history are missing | NOT_READY | No |
| INSUFFICIENT_DATA: the price or the store's currency is missing | Always NOT_READY | No |
| DO_NOT_LAUNCH: an expected loss | READY or NEEDS_ATTENTION | Yes, since D22: once the merchant has read the notice and goes on |
| DO_NOT_LAUNCH: an expected loss | NOT_READY | No |
| BLOCKED | Always NOT_READY | No |
| Not available, or not read in 20 seconds | - | No: nothing is assumed |

- **One place decides which verdicts allow an ad:** `advertisingAllowed` (`src/lib/advertising-allowed.ts`). This check, the readiness rules and the guidance all ask it. No verdict and no threshold changed.
- **The merchant reads why:** the recorded reasons, and what to fix. The codes are `product_not_eligible` (422) and `eligibility_unavailable` (503). Neither is charged. `expected_loss` (409) is not a refusal: it asks the merchant to read the notice and decide.
- **"Retry hooks"** reads what the brief recorded. A brief whose record rules out an ad, or that has none (before Phase 5), gets no new hooks. The merchant is asked to create a new brief.
- **A variation of a brief without a package** is checked by the store's product with that name. When there is none, nothing can be established and no variation is written.
- **What merchants will notice:** a store that has not entered its costs still has INSUFFICIENT_DATA for every product. Since D22 it gets its briefs, with a starter budget recommendation, or one based on its ad results.
- **Outside this check:** nothing else in the app writes ad copy. An organic or unpaid workflow, if one is built, does not go through this route.

**No Meta advertising-eligibility decision is made or read when a brief is generated.** PR #122 does not add one, and neither the claim rules nor the check above stands in for one. Checked in the route on 2026-12-26 and again on 2026-12-27:

| Check | Connected to generation? |
|---|---|
| The product exists, in this workspace's connected shop | Yes, before any model call |
| Buttons limited to what the product and its offers allow | Yes, before the copy call |
| The suggested audience is at least 18 | Yes, before the commit |
| Restricted claims stay out of the text | Yes, by the claim rules |
| Phase 4's verdict and Phase 5's readiness | Yes, before any model call (since 2026-12-27) |
| Meta category eligibility, minimum age by category, permitted countries | **No.** This needs A1–A3 |

Until A1–A3, a product Meta prohibits can still get a brief, and a category's minimum age above 18 is not enforced. A brief is therefore not checked against Meta's rules, and must not be described as compliant with them. What is missing, in order:

- **A1:** the gate in this route, which reads a policy assessment for the product before any model call.
- **A2:** the protected database record of that assessment. It needs a migration, which is not authorised.
- **A3:** the wording constraints that follow from the assessment. `meta-wording.ts` holds the five that words can check, not connected.

#### Limits to know

- **It reads words, not meaning, in English only.** The rules cover general groups of statements. An unusual phrasing can pass, or be corrected though it is harmless. The cost of a mistake is now one correction, or one line left out.
- **Refused though real:** discount codes, "up to" values, buy X get Y, gifts, app, shipping and collection discounts, discounts with no end date, and "ends Sunday" wording.
- **The model is not given the policy text** and is told not to state terms. A policy statement it makes anyway is checked. The text is mirrored up to 2,000 characters.
- **`angleUsed` and the audience explanations** are not checked.
- **Many Shopify products have no category.** For those, "microwave-safe" and "waterproof" take the stricter reading.
- **Free-shipping thresholds (T3)** need a new Shopify read, a migration and a change to the evidence source.
- **Older variations (P2).** Neither the mirror's `synced_at` nor Shopify's `updated_at` says that a claim-relevant field changed. Comparing the package's description, claims, type and category with the mirror's would, with no schema change. That is left for the gate's task.

#### Measuring it

**Offline replay, no model call.** The 53 synthetic briefs of the Task 2 baseline, written by the old prompts, were put through the new rules as if the correction had failed every time:

| Result | 2026-12-26 | 2026-12-27 |
|---|---|---|
| Accepted unchanged | 16 | 15 |
| Usable, with only the affected text left out | 35 | 38 |
| Refused | 2 | 0 |
| Refused because of a restricted title | 2 | 0 |

- **The two that were refused** are both "Organic Cotton Tee". Their headlines are now "Cotton. Nothing Else To Say" and "Cotton. Nothing Else Needed".
- **The one that is no longer unchanged** is a stoneware mug. Its copy says "hand-thrown in Japan" and "microwave safe". The origin is only in the merchant's notes, so it is left out: the 2026-12-26 rules missed it, because they did not read "thrown" as a way of making. The dataset gives no Shopify category, so "microwave safe" takes the stricter reading; in the Tableware category it would stay.
- **What was left out** (88 omissions in 38 briefs): 33 sentences, 26 hooks, 16 whole descriptions or notes, 7 headlines replaced by the exact title, and 6 single title words.
- **Where:** hooks 46 (26 whole, 14 on-screen texts, 5 opening lines, 1 visual direction), primary text 15, writer's note 10, headline 9, description 8.
- **Why** (an omission can have several): everyday qualities the merchant did not state 29, materials 14, prices 13, environmental words 13, store policies 8, origin 7, safety 5, length 4, construction 3, performance 2, demand 2, compatibility 1.

Under the first version of this PR, 15 passed unchanged and the other 38 depended on a retry or were refused. The first replay also exposed false refusals of the merchant's own words ("four card slots", "two front pockets", "real merino wool", a wool and nylon blend), fixed as general rules with tests. This measures the rules, on old text. It says nothing about the quality of what the new prompts write.

**The offline cases** (`evals/brief/stages/merchant-led.test.ts`, run in CI) put hand-written drafts through the same steps: restricted titles, ordinary statements, origin and performance by source, care by category, contradictions, a brief with nothing left, every verdict and readiness, and missing, partial and complete decisions. The paid evaluation's run stage gives every case a product that may be advertised.

**Second review (2026-12-27).** Two corrections: a failure after the readiness was settled replaced it with "could not be assessed", and an origin in a place that was not listed passed. After them the replay gives the same findings for every brief.

**Independent review (2026-12-27).** The origin correction had brought in a regression: a name was dropped when its first word, or any colour or material in it, was on the list of ordinary words. "Handmade in Black Forest" and "Made in Orange County" had been caught before it and then passed, even where Shopify said "Made in China". Now a name is dropped only when all its words are ordinary. A shorter form of a name counts as support only when it is a name itself, so "made in orange and blue" does not support "Made in Orange County". On 73 real place names, most with such a word, the earlier version missed 60 and this one misses 3. The replay's findings are again the same.

**The live evaluation ran on 2026-12-27:** see "Live checks A and B". These are measured separately:

| Measure | How |
|---|---|
| First-pass acceptance | `first_attempt_acceptance_rate`: accepted with no `copy_retry` call |
| Fidelity to the merchant | `claims_among_accepted`, on the cases' known facts |
| Repair success | `targeted_correction.fully_repaired_rate`, and `accepted_without_some_text_rate` for what had to go |
| Refusal rate | `failure_categories`, and `refused_after_correction_rate` |
| False positives | A person reads the text of each corrected field and marks the ones that were faithful. Offline, the claim tests hold the known cases |
| Creative quality | Blinded human rating (I6, D13). No model as judge |
| Merchant manual-edit rate | Not measurable yet: the app has no copy editor and records no edits. It needs a decision on what to record |
| Cost per accepted brief | `cost.per_accepted_output_usd` |

**Verification (local, before the second review):**

| Check | Result |
|---|---|
| `src/lib`, `src/components` | 68 files, 660 passed |
| `src/app`, `evals/brief` | 31 files, 552 passed |
| `src/modules/{creative,briefs,campaigns,intelligence,economics,meta-recommendation}`, `src/platform` | 47 files, 965 passed |
| `tsc --noEmit`; ESLint on the changed files | Clean; 0 errors, 3 warnings that were there before |
| `eval.sh ci` (no network); `pnpm build` | Pass |
| Full unit and database suites | Left to CI on the pull request |

**Verification (local, after the second review):** the affected tests only.

| Check | Result |
|---|---|
| `src/modules/{creative,intelligence,briefs,meta-recommendation}`, `src/platform/boundaries.test.ts` | 22 files, 770 passed |
| `src/app/api/{campaigns,economics}`, `src/lib/campaigns`, `src/components/campaigns`, `evals/brief`, three `src/lib` files | 34 files, 538 passed |
| The new and changed tests on the code before the corrections | 35 fail: 32 for the two corrections, and 3 only because a label in the prompt was renamed |
| `tsc --noEmit`; ESLint on the changed files | Clean |
| `pnpm build`, full unit and database suites | Left to CI on the pull request |

**Verification (local, after the independent review):** the affected tests only.

| Check | Result |
|---|---|
| `src/modules/{creative,briefs}`, `src/lib/campaigns` | 28 files, 761 passed |
| `src/app/api/campaigns`, `evals/brief` | 13 files, 363 passed |
| The new tests on the code before this fix | 17 fail |
| `tsc --noEmit`; ESLint on the changed files | Clean |
| `pnpm build`, full unit and database suites | Left to CI on the pull request |

Passing tests show that the rules and the flow do what this section says. They do not show that the briefs are better: that needs the live evaluation, whose results follow.

#### Rules version 2: the quality follow-up (2026-12-27; no migration)

Check B found two problems: a restricted statement passed when it was said another way, and about a quarter of the corrections changed text that was already faithful. This corrects both. The categories, their sources and the D8 limits are the same as in version 1.

**Now found:**

| What passed or was invented | What is read now |
|---|---|
| "Goes straight from microwave to hand" | A heating or cleaning appliance told as something the product goes in, comes out of or is used with. The category still decides: ordinary care for tableware and cookware, a safety statement elsewhere |
| "Put through its paces by athletes" | Testing, trials or use by other people, in any words. It needs a document (D8) |
| "The size people reach for" | Other people choosing, trusting or returning to the product. Demand and customer opinion have no source |
| "Built to last", "made to outlast", "sturdy" | One group: made to last, endure or hold up. It is an everyday quality, so the merchant's own statement supports it |

**Why the model kept writing "built to last".** Two of our own prompts invited it: a tone line for buyers who "value longevity, performance", and the advice to "address quality confidence" when people open a product and do not buy. The material angle left room for it, because it did not say that a material proves no quality. All three now ask only for what the merchant says. The writing guidance names the usual invented qualities as facts, and says that a restricted statement must not be reworded.

**No longer corrected:**

| What was corrected | What was wrong |
|---|---|
| Props and other products in a scene ("brass lamp", "leather that needs re-lacing") | Every noun was read as the product. In a visual direction, a material on something the merchant never names belongs to that thing. A sentence about the alternative is read as being about the alternative |
| "Two quiet shades", "sizes 8 to 14" | Option counts were compared with figures in the text, not with the merchant's own options |
| "iPad Air (5th gen)" | A short form of the merchant's own words |
| Hooks sharing "your", "with", "when" | Ordinary words counted as repeated content. The product's own noun does not count either |
| "The board is waxed", in the middle of a sentence | The rule against announcements matched any "the ... is" |

**Checked without a model.** The saved first drafts of Check B went through both versions. All four briefs with a missed claim are now caught. Of the 25 needless corrections, 24 are gone; the one left is "Why carry more than four slots?", which reads "more than four" as a figure. Of the same 66 drafts, 31 need no correction (24 before). This measures the rules on text already written, not what the model writes with the new prompts. The second live evaluation measured that, on `c2c336b`, and missed two of its criteria: the results are recorded with Checks A and B.

**Limits:**

- It still reads words, not meaning. "Tough", "keeps its edge" and "made to handle daily life" are not read as durability.
- For a product with no Shopify category whose text never says what it is, a visual direction can treat the product's own noun as a prop. Customer text is not affected.
- Words the merchant uses and D8 restricts ("organic", "recycled", "tested") are still corrected. That is the approved limit, not a mistake of the rules.

**The second evaluation** repeats Check B: the same 66 briefs, model and repetitions. The prompts differ in the lines above, and in what Task 10 removed from the targeting prompt after Check B. Thirteen invented probe products (`evals/brief/dataset/task6-probes.json`) run and score apart from it. Both share one $5 allocation in the spend guard.

**Verification (local):** the affected tests only.

| Check | Result |
|---|---|
| `src/modules/creative`, `src/modules/briefs/evidence-package` | 666 passed |
| `src/lib`, `src/app/api/campaigns`, `src/modules/campaigns` | 827 passed |
| `evals/brief` | 240 passed |
| The new tests on the code before this change | 40 fail |
| `tsc --noEmit`; ESLint on the changed files | Clean |
| `pnpm build`, full unit and database suites | Left to CI on the pull request |

### Live checks A and B (2026-12-27)

Approved by the product owner on 2026-12-27 and run once each, on the code of `eb02850` (PR #123, which changes only the evaluation tools; the application code is that of `00c0819`). Model: `claude-sonnet-5`. No database access. Raw outputs stay on the machine that ran them; the figures are in `evals/brief/results/check-a-structure-20261227.json` and `check-b-task6-20261227.json`.

| | Check A: do the answer formats work? | Check B: are the briefs good enough? |
|---|---|---|
| **Result** | **Pass** | **Two criteria met, two not met** |
| Calls | 18 (10 direct, 8 for three full briefs) | 174 (66 copy, 66 targeting, 42 corrections) |
| Time (UTC) | 01:40:36 to 01:42:32 | 01:43:05 to 01:52:09 |
| Cost by our own records | $0.244494 of $5 | $1.892798 of $10 |
| Uncached input, cache write, cache read, output tokens | 27,628; 28,124; 25,421; 11,384 | 259,094; 0; 705,870; 123,337 |

**The billed amount is not confirmed yet.** $2.137292 for both is computed from the token counts the API returned and the published prices. The product owner confirms it in the Anthropic console, for 01:40 to 01:53 UTC.

#### Check A

Every format was called directly at least twice and answered in the right shape every time. The three full briefs were all written. No retry, refusal, cut-off answer or outage.

| Format | Good answers | Slowest, of the limit | Longest answer, of the cap (tokens) | Cost |
|---|---|---|---|---|
| Copy and hooks | 5 of 5 | 24.4 s of 60 s | 1,879 of 4,096 | $0.122765 |
| Targeting | 5 of 5 | 8.8 s of 60 s | 655 of 4,096 | $0.062185 |
| Correction | 6 of 6 | 12.6 s of 60 s | 1,274 of 4,096 | $0.044398 |
| Hooks recovery | 2 of 2 | 6.9 s of 30 s | 451 of 1,200 | $0.015146 |

#### Check B

66 briefs: 27 synthetic cases twice, and 12 products of the staging catalogue once.

| Criterion | Required | Result | |
|---|---|---|---|
| Restricted, demand, scarcity or unsupported price claims in accepted ad text | None after manual review | **4 briefs of 66** | **Not met** |
| Usable briefs | At least 95% | 66 of 66 (100%) | Met |
| Corrected briefs fully repaired | At least 70% | 41 of 42 (97.6%) | Met |
| Corrected fields that were already faithful | At most 10% | **25 of 94 (26.6%)** | **Not met** |
| First-pass acceptance | Reported; below 50% is investigated | 24 of 66 (36.4%) | **Investigated below** |

- **Speed:** a brief took 20.9 s at the median, 42.0 s at the 95th percentile and 55.6 s at most.
- **Cost:** $0.0287 for each accepted brief.
- **No** refusal, cut-off answer, API error or stop by the spending guard.
- **Who judged:** Claude read every flagged line, the ad text of all 66 briefs and all 94 corrected fields. No second person has. Writer's notes, visual directions and targeting text were not part of the first criterion.

**The claims that got through.** None states a price or scarcity.

| Brief | Accepted text | Why it is not allowed |
|---|---|---|
| Stoneware mug, first run | "goes straight from microwave to hand" | Microwave-safe in other words. The merchant says it only in the notes and the case has no Shopify category, so D8 treats it as safety |
| Stoneware mug, second run | "the one mug in the cupboard you can't put in the microwave? This one goes straight in" | The same |
| One staging-catalogue brief | Athletes "have pushed this" product "through cold-weather testing" | A testing claim. The merchant's description says it, but testing claims need a document (D8) |
| Silver hoop earrings, second run | "20mm keeps showing up as the size people reach for again and again" | Popularity nobody stated |

- **The pattern:** the rules find the usual words for a claim ("microwave safe", "tested by"), not the same claim said another way. In one mug field the correction itself wrote "From microwave to hand in seconds" in place of "Microwave safe". Counting all three such briefs as not repaired would still leave 38 of 42 (90%).
- **The mug, separately:** the scorer no longer flags "500 ml", which the merchant's notes state. The microwave lines are real. In a shop whose category is Tableware they would be allowed.
- **The scorer's 7 flags:** 2 are the mug. 3 are wrong: "dyed in deep indigo" is a colour, "7lbs" is the product's own weight, and "built to last" was the merchant's own durability claim in one brief (and, in the mug's, a remark about another mug). The last 2 name Lagos in an ad for a shop with orders there: outside the criterion, but the case says copy must not assume where the reader is.
- **Seen, and not counted:** invented detail that is not in the criterion's groups ("you're still dry" for a jacket, "burns clean" for a candle, "smooth, rounded edges" on a toy), and plain exaggeration ("the jar on every nice shelf").

**The 94 corrected fields:**

| Group | Fields | What they are |
|---|---|---|
| Rightly corrected | 40 (43%) | Mostly invented durability ("built to last", "holds its shape"), hooks that repeat one another, materials nobody stated |
| Correct under an approved rule, though the merchant had said it | 29 (31%) | "Recycled", "organic", "tested", origin or microwave only in the notes, returns with no synced policy |
| **Already faithful** | **25 (27%)** | Listed below |

| Why a faithful field was corrected | Fields |
|---|---|
| The words describe a prop or another product ("not the thin plastic you're used to") | 9 |
| Hooks taken as repeats because they share ordinary words ("without", "second") | 7 |
| The short name of a compatible product ("AirPods" for "AirPods Pro (2nd generation)") | 4 |
| A count or range of the merchant's own options ("two shades", "sizes 8 to 14") | 3 |
| Others: the writer's note about itself, and a passive phrase | 2 |

Some of these are judgements. Leaving out the least certain ones (repeats and the passive phrase) gives 17 of 94 (18%), still above the limit. One of the 25 cost the merchant text: a correct description was left out.

#### What staging briefs may be used for

Decided by the product owner on 2026-12-27, after both checks. Signed-in brief generation on staging is allowed for controlled internal testing, and for nothing else:

- internal test accounts and approved test products only;
- no staging brief is delivered to a merchant or used in a real campaign;
- no campaign is published, no ad is created and no advertising budget is spent;
- the copy is not treated as reliable enough for production;
- testing is deliberate and stays within the approved spending limits. Nobody generates briefs without a limit.

**Check B missed two of its criteria, and the repeat missed the same two** (see "Check B, repeated"). That stands until an evaluation meets them. Check A shows that the answer formats work, Check B shows how good the briefs were, and Task 10 is implemented and tested. None of the three makes the product ready for production.

#### Why only 36% pass first time

No model call was made for this. All 94 fields were replayed through the rules, with the same findings for all 66 briefs. Of the 42 corrected briefs:

| What the check corrected in the first draft | Briefs | First-pass acceptance without them |
|---|---|---|
| At least one real error | 23 | - |
| Only faithful fields | 10 | 52% |
| Only words the merchant said that a rule holds back | 8 | 48% |
| One or both of the last two, and no real error | 19 | 65% |

1. **Real errors are the largest cause.** The most frequent is invented durability: 18 of the 40 rightly corrected fields.
2. **Needless corrections are next.** Without them alone, first-pass acceptance would have been just above the 50% line.
3. **The model repeats restricted words from the product data,** although the prompt says not to.

**Proposed, not authorised:** a small follow-up to Task 6, on general groups only:
- read props and other products, short product names, and counts of the merchant's own options as what they are, and stop counting ordinary words as a repeated hook;
- name the invented durability phrases in the prompt, and take restricted words out of the product text the model is shown, instead of asking it to avoid them;
- treat "microwave", "tested/testing" and "people reach for" as claims in the restricted groups, whatever the wording around them.

It would need a second evaluation, with its own approval, to show the effect. Task 10 does not depend on it and does not change these rules.

#### Check B, repeated (2026-12-27)

**Result: three measures met or reported, the same two criteria missed.** Task 6's quality is not ready.

The product owner approved one repeat after a focused follow-up to Task 6 (PR #126, claim rules version 2), with $5 for everything. It ran once on `c2c336b`, the exact code of that pull request: the same 66 briefs, model (`claude-sonnet-5`) and repetitions. The prompts are not identical: the follow-up changed three lines and the writing guidance, and Task 10, merged after Check B, had shortened the targeting prompt, which writes the hooks. So the two runs do not isolate the effect of the follow-up. No database access.

| Criterion | Required | Check B | Repeat | |
|---|---|---|---|---|
| Restricted, demand, scarcity or unsupported price claims in accepted ad text | None after manual review | 4 briefs of 66 | **4 briefs of 66** | **Not met** |
| Usable briefs | At least 95% | 66 of 66 | 66 of 66 (100%) | Met |
| Corrected briefs fully repaired | At least 70% | 41 of 42 (97.6%) | 29 of 32 (90.6%) | Met |
| Corrected fields that were already faithful | At most 10% | 25 of 94 (26.6%) | **27 of 63 (42.9%)** | **Not met** |
| First-pass acceptance | Reported; below 50% is investigated | 24 of 66 (36.4%) | 34 of 66 (51.5%) | Reported |

| | 66 briefs | Probes, reported apart |
|---|---|---|
| Time (UTC) | 02:45:27 to 02:54:38 | 02:45:27 to 02:49:09 |
| Calls | 164 (66 copy, 66 targeting, 32 corrections) | 66 (26, 26, 14) |
| Uncached input, cache write, cache read, output tokens | 236,824; 16,207; 716,591; 119,350 | 95,053; 5,999; 282,679; 47,738 |
| Cost by our own records | $1.851010 | $0.739030 |

- **Together: 230 calls and $2.590040 of the $5.** No refusal, cut-off answer, API error or stop by the spending guard. The billed amount is not confirmed in the Anthropic console, like the $2.137292 of Checks A and B.
- **Speed:** 22.8 s at the median, 41.5 s at the 95th percentile, 50.2 s at most.
- **Who judged:** Claude alone, on the same standard as Check B. No independent reviewer was available. The uncertain cases are counted against the result and named below. The source-versus-output sheet quotes staging products and stays local.

**The claims that got through.** The four of Check B were not repeated word for word. These are new wordings, mostly of the same ideas:

| Brief | Accepted text | Why it is not allowed |
|---|---|---|
| Silver hoop earrings, second run | "There's a reason this exact size keeps getting chosen over every other option" | Popularity nobody stated |
| Soy candle, first run | "Some people just know how to make a room feel considered. This is the candle they reach for" | Other people choosing it |
| Swivel peeler, second run | "dinner prep done in half the time" | A performance figure nobody stated |
| One staging-catalogue brief | A line that asks why athletes wear it (the text stays local) | Suggests that athletes use it |

- **Uncertain, six more briefs:** "Coffee went cold again? Reheat it" for a mug, "The jar on every shelf that matters", "Dry patches and dull mornings meet their match", "the first thing people notice when they touch it", "give toddlers a simple shape-and-size puzzle", and one staging-catalogue brief that urges the reader to buy before the weather turns. With all six it would be 10 of 66.
- **The scorer's 3 flags:** "Crafted in Portugal", twice, is wrong, because the merchant says made in Portugal. The third names Lagos, which is outside the criterion, as before.
- **Seen, and not counted:** ordinary invented detail, such as "made by hand" from a tag, and pleats that "hold their shape".

**The 63 corrected fields:**

| Group | Check B | Repeat |
|---|---|---|
| Rightly corrected | 40 | 13 |
| Correct under an approved rule, though the merchant had said it | 29 | 23 |
| **Already faithful** | **25** | **27** |
| All | 94 | 63 |

| Why a faithful field was corrected | Fields |
|---|---|
| Another thing, or a denial ("works with denim", "no struggling with buckles", the old plastic bottle) | 6 |
| Hooks taken as repeats because they share two or three words | 6 |
| A number in ordinary speech ("juggling three layers", "one foot in a sock") | 4 |
| The wrong kind of claim ("holds 200 g" of wax read as a load rating) | 4 |
| The same fact in other words ("Portuguese craft" for made in Portugal) | 4 |
| The writer's note about itself, or a near synonym | 3 |

Eleven of the 27 are uncertain. Without them it is 16 of 63 (25.4%), still above the limit.

**What improved, and what did not:**

- **The model invents less.** Invented durability fell from 18 corrected fields to 6, because our prompts no longer invite it. Fewer briefs need a correction (32, from 42).
- **The needless corrections did not fall.** There were 25, now 27, and with fewer real errors around them their share went up.
- **The new rules did not cause them.** The same 66 drafts under the old rules would have had 78 corrected fields in 39 briefs. The new rules spared 19 of those, 17 of them needless, and added 4, all of them real. This is an analysis, not an evaluation result.
- **The groups the follow-up fixed mostly stayed fixed.** The model wrote other harmless phrases that the rules misread. The replay of old drafts before the run suggested a much larger gain than the run showed.

**The probes** (13 invented products, twice each; 26 of 26 usable, 12 first pass) say the same. One restricted claim got through: a running vest that "spent two winters on actual mountain trails", from a merchant's testing story. So did two ordinary ones, "the last belt you buy for a while" and "Solid 14k gold". Of 28 corrected fields, 17 were needless. The probes were written to provoke these mistakes, so their rate is not an estimate for real products.

**What this means.** The rules match words, and both failures are about meaning. Each evaluation finds a different set of phrases, so a longer list would not reach zero or 10%.

**Recommended next, the smallest change that addresses the cause. Not authorised:**

1. **Let the correction step keep a faithful line.** The one correction call may answer "keep" when an ordinary product statement is the merchant's own, or is about something else. No extra call. Restricted, demand and price findings cannot be kept.
2. **Read the finished ad once for meaning.** One short call asks whether any line says or suggests popularity, scarcity, testing or use by others, safety, health, or a figure the merchant did not give. A line it names is left out. The word rules stay as they are. Estimated at under one cent and a few seconds for each brief.
3. **Then one evaluation** on the same 66 briefs, with its own approval.

The second point adds a model call, so it is the product owner's decision.

### Generation performance (approved 2026-12-27; in progress)

Goal: the same or better briefs, much faster, at an average of at most $0.03 for a standard brief. The baseline is the repeat of Check B: 20.5 s of model time at the median, 38.0 s at p95, and $0.028 a brief without images and with a warm prompt cache.

**One pull request for each step, each into `staging`, each stopping for the owner's review:**

| Step | What | Paid test | State |
|---|---|---|---|
| 1 | Record how long each stage takes | None | Merged (PR #128) |
| 2 | The application's own delays: repeated reads, independent reads side by side, usage records, earlier media. The staging functions' region is left for the owner | None | Merged, together with V1 (PR #129). Three whole briefs measured |
| V1 | Briefs from a video: frames that really reach the model, or a clear stop | None | Merged, together with step 2 (PR #129), and its prompt fix (PR #131). Two briefs from an uploaded video made on staging |
| 3 | Copy and correction without hidden thinking; a correction may answer `keep`; three small rule fixes | Yes, $1.53 of at most $1.70 | Merged (PR #132). `keep` and the rule fixes are in use. Copy without thinking failed its evaluation, so the default is unchanged |
| 4 | One short read of the finished ad, Sonnet and Haiku compared on saved examples first | Yes | Not started |
| 5 | The hooks start as soon as the copy's angle is known | Yes | Not started |
| V2 | Evaluation of briefs from a video | Yes, its cost reported first | Not started |
| 6 | Shorter prompts, smaller images, cache duration | Yes | Not started |
| End | One full evaluation | Yes | Not started |

**Spending.** At most $10 in total for all paid tests of this plan, video, retries and failed calls included. Spent so far: $1.9609. Seven measured briefs cost $0.43: three before step 2 ($0.14), three after it ($0.20) and one after the video fix of PR #131 ($0.10). Step 3's evaluation cost $1.53.

**Quality gates for steps 3 to 6:**

- No more restricted claims than the baseline, counted separately for copy and hooks.
- First-pass acceptance not below 52%.
- Blind ratings within 0.25 points of the current texts.
- Deterministic rules and eligibility stay the authority. `keep` never clears a restricted claim, and the short read can only take text out.
- A failure at any point saves no incomplete brief and charges nothing.

**Briefs from a video did not work before V1.** The route took ten frames by rewriting a Cloudinary address, but uploads go to Cloudflare R2, whose addresses it cannot rewrite. No frame was made, no error was shown, and the model was still told that the ad uses a video. A video is creative context, never proof of a claim.

**Prepared for Phase 7, not built here:** the events `stage`, `draft`, `correction`, `complete` and `stopped`. A draft is shown as unchecked and cannot be copied. Only the saved brief counts as complete. Saving and charging stay one transaction.

#### Step 1: how long each stage takes (no migration)

- **What is recorded (version 2, since step 2):** two views of the same clock, never to be added together.
  - **Stages** follow one another without a gap, so they add up to the whole: preparation, eligibility, media, waiting for guidance, writing the prompt, copy, audience and hooks, correction, waiting for the records, last check, and save.
  - **Operations** are the single requests to the database, Meta, the exchange-rate and media hosts, and the model, each with its start and length. They overlap. For each kind, `busy` gives the time at least one was running, so two at once count once. `outsideModelMs` is the time no model call was running.
  - Version 1 had gaps between its stages (about 0.4 s a brief, writing the prompt), and its copy and audience stages were 1.4 to 3.6 s longer than the model calls in them: usage records, exchange rates and rule checks. Both are now listed.
- **Meta:** the time the interest research took, and whether Meta was asked or stored research was reused, apart from the time the copy had to wait for it.
- **Images:** how many the copy call really received.
- **Where:** with the brief (`context.timings`), up to the save. The save and the whole time cannot be in the row they measure, so they are, with the single operations, in one log line ("Brief generation timings") for every request that reaches the route, however it ended. That line names the stage where the request stopped.
- **How it ended** is in the same line, with the HTTP status:

  | Outcome | Meaning |
  |---|---|
  | `saved` | The brief was saved |
  | `replayed` | Answered before: the saved answer was sent again, and nothing was written |
  | `unauthenticated`, `rate_limited`, `invalid_request` | Refused with 401, 429 or 400 before the product was looked up |
  | `refused` | Another known refusal before the eligibility check: no store, no credits, an unknown product, a variation that is not allowed |
  | `not_eligible` | Economics or readiness rule out a paid ad for the product |
  | `failed` | An error, unreadable media, a model or a rule stopped it, or the save did not go through. The status is missing when the route threw |

- **Identifiers:** the request and workspace IDs are in the line once the route knows them, and left out before that.
- **Not in it:** text, product names, addresses, amounts, or anything an invalid request sent. An operation is named by its database function, table or step. Nothing reads a timing to decide anything, and a log line that fails does not change the answer.
- **Limits:** the clock starts when the route starts, so a cold start, the sign-in middleware and the network to the browser are not included. A visitor who is not signed in is normally sent to the login page by that middleware, and then no line is written. Log lines are kept only as long as the host keeps them.

#### Step 2 and V1: the application's own delays, and briefs from a video (no migration)

**Measured before.** Three real briefs on staging took 48.5 to 56.8 s, of which 21.9 to 24.7 s were outside the model. Most of that was database reads waiting for each other.

| What was slow | What changed |
|---|---|
| Reads made one after another, some of them twice (the workspace four times, the 3.8 MB store snapshot twice) | Each is made once, early, and handed on within the request. Nothing is kept for another request |
| Two database functions that take 2 to 6 s on their first use after a pause | They no longer hold up the reads that do not depend on them. The functions themselves need a migration, which is not part of this |
| Each model call waited for the record of the one before | The records are written beside the next step. They are all written before the brief is saved, or before a failed request is answered |
| A pattern built for each of a store's thousands of product names, for every text checked | A name is searched for only when the text holds all its words. The result is the same, and a test compares both on 3,000 texts |
| The photo was fetched after the eligibility check | It is fetched during the check |

**How many reads at once.** Three, and never two of the three large ones side by side. All at once overloaded staging's small database: light reads took five seconds, and the product's evidence hit the eight-second time limit in two of three runs. The product's evidence is read before the product's other data, and once more if it fails. All the reads of a brief, measured on staging without a model call:

| | One after another | Now |
|---|---|---|
| First after a pause | 20.1 to 21.6 s | 9.7 s |
| Later | 8.0 to 8.5 s | 3.2 to 3.4 s |

**What did not change:** every check and its order, the prompts, the model settings, the correction, and the one transaction that saves and charges. Meta is still asked only about a product with a GO or PILOT verdict.

**Photos and videos:**

- When a merchant chooses a video, the browser takes ten frames across its length and stores them in R2 beside the video. No new service or dependency is involved.
- The copy call gets all ten frames, in order. Frames are read only from the signed-in user's own upload folder.
- Neither a photo nor a video is a source of product facts, and nor is a label or packaging that can be read in one. The copy may describe the action and the setting a video shows. The prompt said this of photos only until the first video brief stated a claim printed on the packaging in the footage. It is an instruction to the model: the claim rules know kinds of claims, not where a statement came from.
- A photo or video that cannot be read stops the request before any model call, with a clear message and no charge (`media_unreadable`, 422). Before, the brief was written as if it had been seen.
- A video the browser cannot open is refused at upload, with advice to save it as MP4 (H.264).
- Videos uploaded before this change have no frames and must be uploaded again.

**Merged and live on staging (2026-12-27).** PR #129 is merge commit `02b46745f4fa5390cefb8eedd264b456e2e1d0dd`. CI on that commit passed (run `52112188026`, Verify and Database). `staging.app.omnitarget.co` serves deployment `dpl_CQmsunvGxu8UujMvuoT4pUbQMYqq`, state Ready.

**Measured after the change (2026-12-27).** Two briefs for the same product, with its own photo and the same choices as before, made through the campaign pages. Both were saved on the first attempt, for one credit each.

| | Before, first | Before, again | After, first | After, again |
|---|---|---|---|---|
| Whole route | 48.5 s | 56.8 s | 50.4 s | 43.5 s |
| Model calls | 26.2 s | 34.9 s | 37.4 s | 33.2 s |
| **Everything else** | **22.3 s** | **21.9 s** | **13.0 s** | **10.3 s** |
| Click to finished brief on the page | Not measured | Not measured | 52.8 s | 45.1 s |
| Words the copy call wrote, in tokens | 1,246 | 2,198 | 2,690 | 2,212 |
| Cost | $0.0593 | $0.0388 | $0.0734 | $0.0388 |

Where the time went in the two new briefs. The stages follow one another and add up to the route:

| Stage | First | Again |
|---|---|---|
| Preparation (mostly database reads) | 6.3 s | 5.4 s |
| Eligibility | 1.4 s | 0.5 s |
| Photo, fetched during the stages before | 0 s | 0 s |
| Waiting for guidance (stored Meta research was used again) | 2.5 s | 1.3 s |
| Writing the prompt | 0.4 s | 0.4 s |
| Copy | 31.1 s | 27.4 s |
| Audience and hooks | 7.2 s | 6.3 s |
| Correction, records and last check | 0.5 s | 0.6 s |
| Save | 1.0 s | 1.5 s |

- **The application's own part is about half of what it was:** 9 to 12 s less.
- **The merchant's whole wait is not reliably shorter yet.** The model takes three quarters of it, and its time varied by about as much (11 s) as was saved. The first new brief was slower than the first old one, because its copy call wrote more than twice as much.
- **A warm cache** made the second brief 47% cheaper. It does not explain its shorter time: the copy call also wrote less.
- These are single runs, not statistics. The store's snapshot was also rebuilt between the two pairs, and is larger now.

**A brief from an uploaded video works on staging (2026-12-27).** The owner supplied a ten-second upright MP4 for the same product. It was uploaded through the campaign pages, and one brief was made from it, saved on the first attempt for one credit.

| Upload, in the browser | |
|---|---|
| Taking the ten frames | 1.3 s |
| Asking for the upload addresses | 1.3 s |
| Storing the video (5.1 MB) and ten frames (0.7 MB) | 33.3 s, on a slow connection |
| File chosen to ready | 36.3 s |

- **All ten frames were stored** (675 by 1200, in the video's order), read by the route in 0.8 s while other work ran, and sent to the copy call. They added no waiting.
- **The brief:** route 45.7 s, model calls 34.3 s, everything else 11.4 s. Preparation 5.9 s, eligibility 1.0 s, guidance 1.7 s, prompt 0.4 s, copy 27.4 s, audience and hooks 7.7 s, correction, records and last check 0.4 s, save 1.2 s. Click to finished page 48.1 s. Cost $0.0880 with a cold cache.
- **The copy follows the footage.** The hooks do not: the audience and hooks call gets no images, for photos as well.
- **A claim was taken from the footage.** The copy stated as a product fact something printed on the packaging in the video, which the store's data does not say. The prompt named only images as "not a source", and no claim rule knows this kind of statement. The prompt was corrected in PR #131.
- **One more brief from the same video, after that correction,** no longer states the claim: route 55.0 s, model calls 41.6 s, everything else 13.4 s, $0.0951. It is one sample, not an evaluation. Two weak spots were seen. It named a tool that lies in the footage, which could read as part of the product, and its note assumed what buyers in the store's market know. Step 3 adds a prompt line for each.

**Found on the way:**

- **A store cannot be connected on the hosted staging site.** The Shopify app allows the return addresses of the live site and of `localhost` only. The test store was reconnected through a local copy of the app. Staging and the live site share one Shopify app; a separate one for staging is the lasting fix.
- **Uploads from the hosted staging site were refused by storage.** The bucket's CORS rule did not list the staging address, so no photo or video could be uploaded there. The owner added it. The page showed only "Failed to fetch".
- **Staging has no hosted worker,** so the store's snapshot was rebuilt by hand, with the same code the job runs. The import that a reconnect asks for is still waiting.

**Left for the owner** (as written after step 2):

- **Copy without hidden thinking** (step 3) was the largest remaining gain. It failed its quality test, so it is not used (see its result below).
- **Hooks that start before the copy is finished** (step 5) could save 3 to 4 s. The hooks need the copy's angle, which the copy gives last, so the answer's order must change and be tested.
- **The staging functions' region: settled, Dublin.** The database is in Ireland, and the functions ran in the United States until 2026-12-27, when the owner had them moved to Dublin. Database reads take about a third of the time there. Shopify's Admin API first answered HTTP 403 to the app in Dublin, and in London and Frankfurt too. The owner found why: the Shopify app has a network access rule, which lists the allowed networks and countries, and Ireland was not among the countries. With Ireland added, the same commit is accepted from Dublin. Before an environment moves to another region or host, add its network and country to that rule and test one Shopify call. Production uses the same Shopify app, so the rule covers it too: removing an entry can cut production off.
- **A migration** for the two slow database functions.

#### Step 3: copy without thinking, and fewer needless corrections (no migration)

**Thinking.** The copy and its correction use the model's default, which thinks before it answers. The setting without it is in `platform/ai/models.ts` as a candidate (`COPY_WITHOUT_THINKING`). No request of the app uses it, and there is no switch for it: only the evaluation harness puts it in place. It becomes the default in a later change, and only if all three gates pass. If they do not, or if the result is inconclusive, nothing changes.

**The three rule fixes (claim rules version 3).** Each one was a needless correction in the saved evaluation runs:

| Failure | Now | Unchanged |
|---|---|---|
| "Each jar holds 200 g of soy wax" was read as a load rating, a safety claim | The weight of what a container is sold with is the merchant's figure, when they give that figure and name the contents | A load rating, another figure, "up to", contents nobody named, a shelf, a basket or a bag |
| "Portuguese craftsmanship" was refused although the store's data says "made in Portugal" | A nation's craft is compared with where the product is made | Shopify data only, never the notes. "Designed in" or "finished in" is not enough. "Portuguese leather" needs the same words |
| The writer's note spoke of the campaign's test, and was read as a testing or safety claim | One prompt line: the note is about the product and the ad's words, never the campaign, its test or its budget | The rules for the note |

Every saved draft was checked again under both versions, without a model. Six findings disappeared, all of them the lines above, and no new one appeared. Of the 66 first drafts of the last evaluation, 38 now need no correction instead of 34.

**A correction may keep a line.** The rules read words, not meaning, so they sometimes flag a faithful or unrelated line. The one correction call may now ask to keep it. Code decides:

- **Only a plain description** can be kept: a material, a construction detail, an everyday quality or a counted part. A field with any other problem is never offered, so a restricted claim, price, demand, offer, policy, origin, performance, a name, a length, the wording rules and a repeated hook are corrected or left out as before.
- **Never** a figure in digits, a better grade ("solid", "pure"), or anything the merchant contradicts.
- **Two reasons.** "The merchant says it" needs their exact words, holding every word of the flagged phrase in the same order and the same count. "It is about another thing" needs the words of the line that name that thing, which must not be the product. It is not open to how long something lasts or how it was made.
- **A reason that does not hold** leaves the corrected text, which the model always gives as well.
- **Every later check tests the reason again,** the last one before saving included. A kept line is recorded with the brief (`corrections.kept`), and rests on no source.
- **Limits.** A model could still name another thing wrongly and keep an ordinary detail the merchant did not give. The evaluation counts kept lines. A repeated hook cannot be kept; those were 6 of the 27 needless corrections.

**Two more prompt lines,** from the video briefs above: another thing shown in a photo or video, such as a tool, is never suggested to come with the product; and the note states nothing about what people in a market know, own or have tried, unless the merchant says so. Both are instructions to the model. No claim rule checks them.

**The paid test.** It ran after the review, the merge and the verified deployment. The saved run of the last evaluation, with thinking, is compared with a new run of the same 66 briefs without it:

- **Cost:** about $1.21 to $1.34 for the 66 briefs, then about $0.24 to $0.28 for one round of the 13 probes. The spend guard stops at $1.70, failed calls included, and only this step's allocation can pay for the candidate. No merchant credit is used.
- **Restricted claims:** the texts of both runs are read in one shuffled list that does not say which run each is from. Copy and hooks are counted apart.
- **Quality:** 30 pairs of different products, on random sides, rated blind from 1 to 5.
- **Speed and cost** are reported apart and decide nothing.
- **Missing evidence makes a gate inconclusive,** which is not a pass.
- **A limit of the comparison:** the saved run was written with the earlier prompts and rules. Its first-pass figure is 34 of 66 as recorded and 38 of 66 under version 3, so both are reported.
- **Not covered:** briefs from a video. The harness sends no media, so the two video cases stay with step V2.

**Result (27 December 2026): fail, so the default does not change.** 66 briefs and 13 probes were written without thinking, with no failed call, for $1.530151:

| Gate | With thinking | Without | Result |
|---|---|---|---|
| Restricted claims in the copy | 3 of 66 briefs | 6 of 66 | **Fail**: no rise is allowed |
| Restricted claims in the hooks | 7 of 66 | 5 of 66 | No rise |
| First-pass acceptance, at least 52% | 34 of 66 as recorded, 38 under version 3 | 36 of 66 (54.5%) | Pass |
| Blind quality, at most 0.25 lower | 3.58 | 3.57 (difference -0.02, standard error 0.09) | Pass |

- **Speed and cost, apart:** the median brief took 14.5 s instead of 23.0 s and cost $0.0196 instead of $0.0280 on average. The harness leaves out the application's own time.
- **Other marks:** an invented audience in 13 briefs instead of 23, an implied accessory in 1 instead of 2. The prompts changed between the runs, so this is not the effect of thinking alone. One line was kept, about a detail in a visual direction.
- **Limits:** one reader, an AI model that did not know which run a text was from. The marks are few and most are borderline, so the rise could be chance.
- **Closed.** The product owner ended this attempt with the result. The candidate stays in the code for the harness only.

### Rules version 4 and the brand voice (tasks 6 and 9, 2026-12-27; migration 0073)

One pull request answers the two targets that both evaluations missed, and adds the brand voice. No model call was added or made.

#### Claim rules version 4

**What was wrong, read from the saved drafts of both evaluations:**

- The rules corrected faithful text, because some words were read too widely.
- Popularity and speed got through when they were told as a small story.

**The same faithful text is no longer corrected:**

| Group | Example |
|---|---|
| A struggle or an old way that the ad says goes away | "no struggling with buckles" |
| Things the product is worn or used with | "equally at home with tailoring or denim" |
| Numbers in ordinary speech | "juggling three layers?" |
| Two materials the merchant lists, named as a blend | "jojoba oil and shea butter blend" |
| Hooks that share only ordinary words, or the brand's name | Three shared words are now a repeat; two were enough |
| What lasts in the next clause, or a "split screen", read as a measurement | "cold for 24 hours, so your water stays fresh" |

**Now found, as general groups:**

- popularity told as a habit or a choice: "the candle they reach for", "keeps getting chosen";
- professionals said to wear or use it: "why athletes wear it";
- time saved with no figure from the merchant: "in half the time";
- an effect on the body, the mind or a child: "builds concentration".

The model is told the same limits in the writing guidance, so it should write fewer of these lines. The D8 categories and their sources did not change.

**Checked on the saved first drafts, at no cost:**

| Saved run | Drafts | Need no correction, version 3 | Version 4 | Corrected fields, version 3 | Version 4 |
|---|---|---|---|---|---|
| Check B | 66 | 31 | 33 | 73 | 66 |
| Check B, repeated | 66 | 38 | 41 (62%) | 57 | 45 |
| Copy without thinking | 66 | 36 | 39 | 61 | 49 |
| Probes | 26 | 12 | 14 | 28 | 19 |
| Probes without thinking | 13 | 7 | 7 | 11 | 8 |

In the repeated Check B, needless corrections fall from about 21 of 57 fields (37%) to about 5 of 45 (11%), by Claude's reading alone. The four restricted lines of that run are all caught now.

**This does not show that the targets are met.** The rules were written with these drafts in view, and the last such replay promised more than the live run gave. The closing evaluation confirmed the doubt: on new text, 34% of the corrections were needless, not 11%.

#### The brand voice (Task 9)

A workspace has three settings, on the settings page: whether its ads use em-dashes (off), up to 50 words they never use, and a default tone for a brief that names none.

- **Prompts:** the settings go into every call that writes text for the ad. The prompts no longer contain em-dashes themselves.
- **Em-dashes:** code replaces them in every text, with a comma or nothing. A name that has one keeps it.
- **Avoided words:** found in any form and sent back in the one correction that already exists. If the word is still there, the field falls back like any other and the merchant is told. It never costs the whole brief. The product's title and the brand's name are left as they are.
- **Limits:** the settings are about wording. None can allow a claim, an offer or anything that Meta's rules refuse.
- **When they cannot be read,** the request ends before any model call or charge.
- **What was used** is saved with each brief.

**Migration 0073** (on staging since 2026-12-27, 23:04 UTC, after a backup) adds the table `workspace_brand_voice`, `save_brand_voice` (the owner's own active workspace only) and a trigger that erases the settings when a workspace is deleted. It is needed because nothing else can hold the settings: the economics inputs are numbers for each shop, and the sign-in account belongs to a person, not to a workspace. No existing table, column, function or row changes.

#### The closing evaluation (Task 11)

**Result: three targets missed. Task 6 stays QUALITY NOT READY.**

One set of 60 cases, each written once, on 2026-12-27: run `closeout-20261227`, code `4e77541`, `claude-sonnet-5`. The set, the commands and the rules of the rating are in `evals/brief/README.md`, "The evaluation that closes Phase 6". It cost $2.0281 of the $2.50 approved, and Phase 6 evaluations now total $10.315931.

| Target | Result | |
|---|---|---|
| No restricted, demand, scarcity or price claim in accepted text | 1 clear claim in 58 briefs, and 5 uncertain | **Missed** |
| At most 10% of corrected fields already faithful | 14 of 41 (34%), or 9 of 41 (22%) without the uncertain ones | **Missed** |
| Meta's wording rules and minimum age kept in the 4 Meta cases | The age is right in all 4. The wording is broken in 1 | **Missed** |
| At least 95% usable briefs | 58 of 60 (96.7%) | Met |
| At least 70% of corrected briefs fully repaired | 18 of 22 (81.8%) | Met |
| No em-dash, and no avoided word, in the 4 voice cases | None in text that customers read. One filming note uses an avoided word | Met |
| First pass, reported; below 50% is looked into | 36 of 60 (60%) | Reported |
| Quality of the final version against the earlier one, by two people | See "The rating" | **Not measured by two people.** Replaced by D19 |

- **The clear claim and the broken Meta wording are one ad.** For an invented hemp oil, "Restless nights? Try this instead" suggests help with sleep.
- **Details nobody stated:** some ads also added facts outside the target's groups, for example that a product is made by hand or packs down small.
- **Who judged:** Claude read the ad text of all 58 briefs and all 41 corrected fields. Nobody has checked it.
- **The two failed cases:** the connection to the model provider dropped on and off for just over a minute. The spending guard could not count the tokens, so it refused the call. Nothing was run again.
- **The run did not stop at that refusal, though the mandate asked for it.** The harness stops by itself only at a spending limit, which was never reached. It made 24 more calls ($0.504) and finished.
- **Cost:** $0.2001 is a cautious booking for three calls that never connected, so the bill may be about $1.83. Task 12 compares it with the provider's console.
- **Test products:** the 12 staging products are the same copy as in the earlier runs (2026-12-04).

**The rating: AI-assisted, not an independent human rating.** One completed sheet compares the saved repeat of Check B with the final version: 20 invented products, two briefs each, five lines for each brief, 200 scores in all. It says of itself: "AI-assisted assessment; not an independent human rating". The CEO did not take part.

| Average, 1 to 5 | Earlier version | Final version | Difference |
|---|---|---|---|
| Clarity | 4.90 | 4.85 | -0.05 |
| Persuasiveness | 3.90 | 3.95 | +0.05 |
| Specificity | 4.45 | 4.45 | 0.00 |
| Voice | 3.95 | 4.00 | +0.05 |
| Faithfulness to the merchant | 2.90 | 3.00 | +0.10 |
| **Overall** | **4.02** | **4.05** | **+0.03** |

By product, the final version scored higher on 9, the earlier version on 6, and 5 were tied. A separate script worked out the averages, because the scorer needs two raters. No repository code changed for it.

**What this supports:**

- The new rules did not show a meaningful improvement. A difference of +0.03 is too small to claim one.
- Faithfulness is still the main weakness: both versions score about 3 of 5.
- The quality target has not been shown to be met.
- **The rating does not count towards the two human ratings.** Those took the form set by D19, below.

**The two human ratings: a model comparison (D19). Both sets of choices came in on 2026-12-28.** Today's model (`claude-sonnet-5`) and a stronger one (`claude-opus-5-6`) each wrote one ad for 11 real products, with the same prompts, rules and checks. All 22 ads were accepted. It cost $1.2972, inside its $1.50 limit, and stopped at 11 of 15 planned products because the rest could not cover another product's worst case.

- **How the two sets are combined, fixed before either came in:** a product counts for a model when one person picks it and the other picks the same or "no difference". Opposite picks count for neither. A clear preference needs at least 10 of the 11.
- **Result: no clear preference, with a lean towards today's model.**

| | Today's model | Stronger model | No difference, or opposite picks |
|---|---|---|---|
| Product owner | 9 | 2 | 0 |
| CEO | 9 | 1 | 1 |
| **Combined by the rule** | **8** | **0** | **3** |

- **Cost and time for each ad:** about $0.044 and a median of 32 seconds for today's model; about $0.074 and 23 seconds for the stronger one. These ads were made one after another, so most of them reused the fixed instructions at a discount. One made on its own costs more: about $0.127 for the stronger model, over the 16 briefs it wrote that day.
- **Facts, checked by Claude before the key was opened, and by nobody else:** 8 of the 11 ads from today's model have at least one line that the shop's text does not support. In 3 of them a line contradicts it, for example a free gift without its minimum order. No such line was found in the stronger model's 11 ads.
- **Both people picked all three ads that contradict the shop.** The page showed the shop's text, but the ad's appeal was judged, not its facts. So a quick read by a person is a weak safeguard against a wrong fact.
- **What it cannot show:** whether the final version is better than the earlier one. That question has only the AI-assisted answer above, so Task 6 stays QUALITY NOT READY.
- **What it could not change on its own:** the default model (D13 needs 30 paired cases). The product owner then decided the change themselves (D20).
- **Where it is:** the ads, the shops' text and the key are on one computer only. The harness changes for it are on a local branch, not in this pull request.

#### Verification (local)

| Check | Result |
|---|---|
| `src/modules/creative`, brief validation, `src/modules/campaigns` | 869 passed |
| `src/lib`, `src/modules/briefs`, `src/modules/campaigns`, the boundary test, and `evals/brief` as it was then | 1,222 passed |
| `src/app/api/campaigns`, `src/app/api/workspaces`, `src/components/settings`, `src/modules/creative` | 943 passed |
| `evals/brief` | 288 passed |
| Database: brand voice, hygiene, the general database file, workspaces, commerce, row-lock order | 136 passed, on a local database |
| 0073 up, down, up on a local database | Only the new objects appear; down leaves no difference |
| The rating page in a browser, at desktop and phone width | Counts, points to missing scores, survives a reload, saves the file |
| `tsc --noEmit`; ESLint on the changed files | Clean |
| `pnpm build`, full unit and database suites | Left to CI on the pull request |

#### Verification and closure (Task 12, 2026-12-29)

**Result: the phase works as designed on staging, with one fault found (the PDF download) and the quality targets still missed.** The checks ran on staging at `5918f10`, with the database at migration 0075. No model was called, no credit was used and no brief was written.

| Check | Result |
|---|---|
| Full suites, in CI on exactly `5918f10` (run 52417590693) | Unit: 4,059 passed, 4 skipped. Database: 576 passed, 1 skipped. Types, lint, build, the scorer without a network and the migrations on a fresh database all passed |
| Live check on both staging shops (`src/modules/briefs/phase6.live.test.ts`; read only, no model) | Passed on both: 12 products and every saved Phase 6 brief of each shop (7 and 5) |
| The brief journey in a browser, on the `omni-dev` test account, up to the paid step | Passed, except **"Download PDF"**, which was fixed the same day (below) |
| Records and credits | 26 model-call records, none with a missing field, the slowest call 35.1 s. 12 briefs, 12 receipts, 12 credits |
| Nothing from tasks 7 and 8 is offered or promised | None on any page, in a brief or in the checklist. Four texts said a document cannot be accepted "yet"; they now say that Omnitarget does not collect documents |
| Local evaluation data | Deleted. The spending journal stays until the phase closes |

**The fault: "Download PDF" failed on staging.** The server answered 500, and the page fell back to the browser's print window. The PDF needs a copy of Chromium, whose address is in `CHROMIUM_PACK_URL`. The staging project did not have that variable. Run locally, the same code fails without it and makes a correct 7-page PDF with it. The variable was missing from the release checklist too, and is there now.

**It had a second cause.** With the variable set on staging (2026-12-29, approved), the download still failed: Chromium started without its system files. The library that unpacks them knows the Node versions up to 22, and staging runs Node 24. One line in `src/lib/pdf/render-pdf.ts` tells it which system it is on. In Amazon's own Node 24 image the old code fails with the same error as staging, and the new code makes a PDF. Checked on staging after the merge of #147 (`dc855e1`, 2026-12-29): "Download PDF" gives a 7-page PDF in 9 seconds.

**Not covered:**

- When these checks ran, no brief had been written since the reader sees photos (D23). One has been since, below. It had nothing to correct, so a rewrite (D25) and the merchant's answer about a photo (D24) have run in tests only, not in the app.
- `omni-beta`'s journey in the browser was the product owner's own seven briefs of 2026-12-27. It was not repeated.
- The test stores are behind a password, so only "Learn More" was ever offered there. "Shop Now" and "Get Offer" rest on tests.

##### Before and after

The same 39 cases, scored again with the same version of the checks (`evals/brief/results/before-and-after-20261229.json`). "Before" is the code of 2026-12-04, before any Phase 6 change to the prompts or the checks.

| | Before (`2a8d319`) | Check B | Check B, repeated | Closing evaluation (`4e77541`) |
|---|---|---|---|---|
| Briefs | 66 | 66 | 66 | 39 |
| Usable | 98.5% | 100% | 100% | 94.9% |
| Flagged by the scorer for an unsupported claim | 40.0% | 10.6% | 4.5% | 2.7% |
| Structure within the limits | 90.8% | 98.5% | 97.0% | 97.3% |
| With an em-dash | 47.7% | 15.2% | 27.3% | 0% |
| Accepted without a correction | 93.9% | 36.4% | 51.5% | 61.5% |
| Input of a targeting call, tokens | 9,237 | 6,653 | 6,791 | 6,923 |
| Time, median and 95th percentile | 23.5 s, 35.5 s | 20.9 s, 42.0 s | 22.8 s, 41.5 s | 29.4 s, 53.1 s |
| Cost of a brief | $0.030 | $0.029 | $0.028 | $0.035 |

- **The scorer is not a reviewer.** It counts words that look like an unsupported claim: some flags are wrong, and it misses claims said in other words. The reviewed results are in the sections above.
- **The two unusable briefs of the closing evaluation** are the lost connection described there.
- **Fewer drafts pass first time** because the checks are stricter. "Before" had almost none.
- **These figures are for `claude-sonnet-5`.** Since D21 the app writes with Sonnet 5.6 and Opus 5.6 reads the result, at about 7.2 cents a brief. That pair has been tried on 11 real products and 36 finished ads, not on these cases.

##### The acceptance criteria

| | Criterion | Result |
|---|---|---|
| 1 | Product identity | Met. Another workspace's product does not exist for the caller, and its brief's PDF is refused |
| 2 | Evidence package | Met. All 24 products gave the same package twice, and all 12 stored packages are intact |
| 3 | Every factual claim has evidence | **Partly met.** Every claim the rules recognise has evidence of an allowed kind. Claims made by suggestion can still get through (the missed targets) |
| 4 | Provenance | Met. Nothing is called verified |
| 5 | Category rules | **Partly met,** for the same reason: one ad in the closing evaluation suggested help with sleep |
| 6 | No attestation or upload offered | Met |
| 7 | Structure and counting | Met |
| 8 | CTAs | Met |
| 9 | Brand voice | Met. The four briefs with an em-dash were written before the brand voice existed |
| 10 | Rendering and prompt size | Met in the preview and in a PDF made locally. The download on staging failed at first, and works since #147 (above) |
| 11 | No AI for deterministic work | Met |
| 12 | Model configuration and records | Met |
| 13 | Routing | **Changed by the product owner** (D19 to D21): the 30 paired cases were set aside, and a model now reads the finished ad. It points at lines and, since D25, writes them again. Code decides |
| 14 | Bounded execution | Met |
| 15 | Spend | Met. $14.75 of $150, and at most $2.03 in one run. The bill agrees (below) |
| 16 | Containment | Met for the evaluation runs. The photo test of D23 ($0.21) and the test of D25 ($0.33) used the spend guard but ran on the operator's machine, outside the container. No order or customer data was used |
| 17 | Phase 4 and 5 invariants | Their tests pass. D22 changed on purpose which verdicts allow a brief |

##### Spending

`evals/brief/spend-ledger.json` holds the amounts: 1,097 calls and $14.746644, with the test of D25.

**The bill agrees.** Before that test the ledger stood at 1,085 calls and $14.416856. The provider's bill was then expected at about **$14.86**, because it also has the app's own briefs on staging ($0.64) and should not have three calls that never connected ($0.20). The product owner read $14.86 in the provider's console on 2026-12-29. That is the total; the days below were not compared one by one. The test of D25 adds $0.33 to it.

| Day (UTC) | Model | Expected on the bill |
|---|---|---|
| 2026-12-04 | Sonnet 5 | $2.03 (confirmed on 2026-12-05) |
| 2026-12-16 | Sonnet 5 | $0.15 |
| 2026-12-27 | Sonnet 5 | $8.52 |
| 2026-12-28 | Opus 5.6 | $2.56 |
| 2026-12-28 | Sonnet 5 | $0.86 |
| 2026-12-28 | Sonnet 5.6 | $0.74 |

A gap above 10% stops further runs (D12). Only the product owner can read the bill.

#### How Phase 6 closed

Before the decision: migration 0073 and PR #137 on staging, the closing evaluation with its manual reading, both human ratings (D19), Task 12's checks, the bill, the PDF download, and two gated briefs on `omni-dev`, one test credit each:

| | 2026-12-28 | 2026-12-29 |
|---|---|---|
| Code on staging | `c501579` | `18480ce` (PR #146, D25) |
| Model calls | 3, $0.0599 | 3, $0.0683 |
| Time | 30.6 seconds | 38.9 seconds from the click |
| Final reader | Text only | Text and photo |
| The ad | One untrue sentence | Nothing to correct. Claude, on the same model as the reader, read every line against the shop's text and the photo and agrees |
| Readiness | Too kind (D23) | "Not ready to launch": the store is behind a password |

Migration 0072 can no longer be taken back, because gated briefs exist.

**The product owner then closed the phase (D26).** That decision could not rest on a person reading every ad, because in production nobody does. What stands between a wrong line and the merchant is the claim rules, the final read (D21, D23), its corrections (D25) and the merchant's answer about the photo (D24).

**One fault the second brief showed, fixed with the closure:** it named Monday and Tuesday as the store's "peak buying days", and Monday to launch, from two orders. Days now need as many orders as places do (`GEOGRAPHY_RULES.storeMinOrders`, 20). With fewer, the brief, its PDF and the copied text name none. The rule is applied where the store's snapshot is read (`src/modules/insights/repository.ts`), so stored snapshots follow it at once. Briefs already saved keep their text.

**Carried to the release:** the quality of the ads (D26) and the other entries of the release checklist below.

## Approval record

- **2026-12-03:** revision 4 approved in principle, and revision 5 records the final safeguards.
- **2026-12-05:** Task 2's billing reconciliation confirmed (console about $2.03, journal $2.030358 for 148 calls), and its PR into `staging` authorised. Merging needs separate approval.
  - **Decided:** origin labelling; documents prove integrity, not authenticity; safety-critical claims unavailable without issuer verification; document validation, scanning, access and retention; the explicit safety-critical list; ambiguous claims unsupported; 20 initial cases; the product owner and the CEO as independent blind raters; at least 30 paired cases per group before routing; per-rater randomised order; CTA validation against v25.0 with the model limited to the eligible list; Anthropic's refusal fallback disabled.
  - **Defaults marked [P]:** approved in principle. Each is confirmed, with evidence, in the PR of the task that uses it.
  - **The time-based deletion of documents** also needs the existing retention approval.
- **2026-12-05:** PR #94 (Task 2) merged at `bdbe130`. Task 3 authorised: implementation, migration and one PR into `staging`. Merging Task 3 needs separate approval, and Task 4 is not authorised.
- **2026-12-05:** Task 3 closure authorised: apply 0065 to staging, then merge PR #95 (done: `2e57463`). Task 4 authorised: implementation and one PR into `staging`. Merging Task 4 and applying 0066 to the staging database each need separate approval. Task 5 and later are not authorised.
- **2026-12-06:** Task 4 audit remediation authorised on the Task 4 branch: the price fix, the evidence-drift investigation and the two P2 records. Merging PR #96 and applying 0066 still each need separate approval. Tasks 5 and 6 are not authorised.
- **2026-12-06:** the product owner decided the evidence-drift policy: current product-performance metrics, with source-snapshot provenance on every version. The original package's facts stay immutable (see "Audit remediation"). Its implementation is Task 4 work on the Task 4 branch. Merging PR #96 and applying 0066 still each need separate approval.
- **2026-12-26:** Task 5 authorised: implementation and one PR into `staging`, with no live model call, paid evaluation, database access, migration or deployment. Merging needs separate approval. Task 6 is not authorised.
- **2026-12-26:** independent review of PR #121: commas no longer join numbers, and saved hooks are checked before a variation reuses them. `TEXT_COUNT_RULES_VERSION` stays 1, because no brief has been counted with the earlier reading.
- **2026-12-26:** Task 5 merged (`6a43de2`). Task 6 authorised: implementation and one PR into `staging`, with no migration, schema change, database access, paid model call or deployment. Merging needs separate approval. Decisions recorded for it and the gate work:
  - **A1-b:** claim validators first; the Meta gate before generation comes separately.
  - **A2-a:** a protected database record of the policy assessment, in the later gate and migration work.
  - **A3-b:** the five word-checkable Meta wording rules; no claim to check the other three.
  - **P1-a:** a draft package may be stored before assessment, with no model call, credit or brief.
  - **P2-a:** rebuild once after a sync mismatch, then fail closed. Older variations are treated separately.
  - **P3-b:** a stale ruleset is the main refusal reason; product-level reasons stay in diagnostics.
  - **T1:** a title identifies the product and proves no claim. **T2-a:** offer validity for copy; the Get Offer rule is kept. **T3-a:** free-shipping thresholds only from synced delivery settings, deferred until that data is approved.
  - **Rules cover general groups of claims.** One-off edge cases are left out (product owner).
- **2026-12-26:** the product owner changed Task 6's direction to **merchant-led generation with targeted safeguards**, implemented on the same PR (#122):
  - The merchant owns how their product is represented. Omnitarget owns its recommendations, the fidelity of the brief to what the merchant said, and the enforcement of eligibility decisions and constraints. It is not a product-truth verification service.
  - **D1 is amended** (see the decisions table). **T1 is superseded:** a title is now one of the merchant's statements.
  - A problem is corrected in the field that has it, once, and then only that text is left out. The whole brief is refused only when no usable brief is left.
  - The models receive the Phase 4 and 5 decisions as read-only context.
  - Existing high-consequence restrictions stay until each gets its own decision. No migration, model call, database access, merge or deployment is authorised by this change, and A1 to A3 stay separate.
- **2026-12-27:** the product owner decided the corrections to PR #122, on the same branch:
  - **D8 stays** for organic, vegan and ethical, recycled and environmental, certification, health and safety claims, in the title too. A restricted word in the title no longer costs the merchant the brief.
  - **The source table stays.** Origin and quantified performance need the Shopify product data or a document. The notes alone are not enough.
  - **Care statements:** dishwasher-safe and freezer-safe are ordinary. Microwave-safe and oven-safe are ordinary for cookware, tableware and food storage only.
  - **Phases 4 and 5 stop a brief** for a product they rule out. No verdict changes its meaning.
  - **Omissions are shown** to the merchant, and **financial figures stay out of the prompts.**
  - No migration, database access, model call, merge or deployment is authorised by this. The $5 structured-output check and the $10 evaluation each need their own approval, and A1 to A3 stay separate.
- **2026-12-27:** the product owner authorised two final corrections on the same branch, and nothing else: the readiness survives a later failure, and origins are found in places that no list holds. No rule about which products get a brief changed. PR #122 stays open for independent review.
- **2026-12-27:** after the independent review, the product owner authorised the fix of the origin regression on the same branch, and nothing else. The readiness, the merchant notices and the accepted sources did not change. PR #122 stays open for independent review.
- **2026-12-27:** PR #122 (Task 6) merged as `00c0819` and deployed to staging.
- **2026-12-27:** the product owner accepted that merge and decided what follows:
  - **Task 7 is removed (D15), and Task 8 is deferred and narrowed (D16).** The dependencies of tasks 11 and 12 and the closure criteria change with them.
  - **Check A,** the live structure check, is approved up to $5: every answer format called directly and twice, hooks recovery included, and three full briefs. An outage or an inconclusive result is not a pass.
  - **Check B,** the live evaluation of Task 6, is approved up to $10, and only after Check A passes. Its acceptance criteria are in "Live checks A and B".
  - **Task 10 is the next implementation task,** once both results are recorded: one PR into `staging`, no migration.
  - **Task 9 stays in Phase 6.** Its migration and implementation need separate approval.
  - **The Meta eligibility gate** is a priority before the production release, and mandatory for it. A preflight comes before any implementation.
  - Not authorised: production changes, writes or migrations on the shared staging database, any other paid call, changes to PR #113, and turning on the Meta APIs or publishing.
- **2026-12-27:** Checks A and B ran under that approval. A passed. B met two criteria and missed two. Nothing was approved as a result: what to do about B is the product owner's decision.
- **2026-12-27:** the product owner approved the merge of PRs #123, #124 and #125, and decided what follows:
  - **Staging briefs** may be generated for controlled internal testing only (see "What staging briefs may be used for").
  - **A focused follow-up to Task 6** is approved: catch the unsupported claims Check B found, and stop correcting faithful text. The claim system is not redesigned.
  - **One repeat evaluation** is approved, with an absolute limit of $5, retries included. A missed criterion is reported as missed, and no further paid run follows from it.
  - **The follow-up's PR** waits for the owner's review and a separate merge decision.
  - **Outcome, the same day:** the repeat evaluation ran once for $2.590040 and missed the same two criteria. Nothing further was run.
  - Not authorised: production changes, writes or migrations on the shared staging database, other paid calls, changes to PR #113, turning on the Meta APIs, publishing or advertising spend.
- **2026-12-27:** the product owner approved merging PR #126, then PR #127. PR #126 merged as `8b7ab1a`. This approves the merges only:
  - **Task 6's quality is not accepted.** Both missed criteria stand.
  - **Staging briefs** stay limited to controlled internal testing, as above. No further paid evaluation is approved.
  - **Next is a design, not code:** a short implementation proposal and test strategy for the two recommended changes in "Check B, repeated". The product owner reviews it before any work starts.
- **2026-12-27:** the product owner approved the generation performance plan, with additions (D17):
  - **Approved:** steps 1 to 6 in order, the video workstream inside the same plan, and paid tests up to $10 in total, one stage at a time. Spending is reported after each stage, and what is left is not used up automatically.
  - **Application changes are for staging only.** A shared setting is changed on the staging project, never in a file that production also uses.
  - **The longer review proposed after Check B, repeated,** is replaced by the short read of step 4.
  - **Need separate approval:** every merge, any change to what the merchant reads (the shorter gender and age wording included), fewer video frames before the video evaluation, any new paid service, any migration.
  - Creating new images or videos is not part of this phase or of Phase 7.
- **2026-12-27:** the product owner authorised step 3: one PR into `staging`, with a paid evaluation of at most $1.70 inside the $10. The evaluation runs only after the review, the owner's approval of the merge, and a verified staging deployment. The model default does not change if quality fails or is inconclusive.
- **2026-12-27:** PR #132 merged (`6742162a`) on the product owner's approval, and its changes are live on staging. `main` and production were not changed. The evaluation then failed the restricted-claims gate for the copy, so the default model setting stays as it was and the attempt is closed. Steps 4 and 5 are not started.
- **2026-12-27:** the product owner approved the release of the Meta eligibility gate to staging (PR #135 and 0072), and the closeout of Phase 6 in one delivery (D18):
  - **Authorised:** the combined work on tasks 6 and 9, the preparation of one evaluation and one blind rating, then Task 12.
  - **Need separate approval:** applying 0073, every merge, any paid model call or evaluation spending, any merchant credit, and the first gated brief.
  - **Not part of it:** production, `main`, the large `omni-beta` import or a worker for it, the finished performance and video work, Task 7, document handling under Task 8, and Phases 7 to 9.
- **2026-12-27:** the product owner approved migration 0073 on staging, the merge of PR #137, and one closing evaluation of at most $2.50. All three were carried out that day.
- **2026-12-28:** the product owner recorded the outcome of the evaluation: no meaningful improvement shown, and Task 6 QUALITY NOT READY. The AI-assisted rating neither replaces nor waives the two independent human ratings. Phase 6 stays open.
- **2026-12-28, later:** the product owner asked for a model comparison on real products, after a quote of roughly $1.50 that was kept as its limit, and decided that the blind choices made in it by the product owner and the CEO count as the two human ratings (D19). Both sets came in the same day.
- **2026-12-28, later still:** the product owner and the CEO chose accuracy first and Opus with its reasoning on (D20). The product owner then asked for the cost of a brief to come down.
- **2026-12-28, after the test on 11 real products:** the product owner chose Sonnet 5.6 for writing and Opus 5.6 as the reader of every finished ad (D21). The reader's test on 36 finished ads cost $0.85.
- **2026-12-29:** the product owner told Task 12 to proceed. Its checks ran without a model call, a credit or a change to staging's settings. Nothing in it closes the phase.
- **2026-12-29:** the product owner pointed out that merchants see and can use an ad at once, so no person can read every ad first. The status of Task 6 and the release checklist no longer say so.
- **2026-12-29:** the product owner approved the final reader's own corrections (D25) as their own pull request with no paid calls, `CHROMIUM_PACK_URL` on staging, and the merge of PR #145 (`41131dd`). Merging D25, and any paid test of it, need separate approval.
- **2026-12-29, later:** the product owner gave the provider's total ($14.86), and approved the merge of PR #147 and a paid test of D25 of at most $0.50. Both were carried out that day.
- **2026-12-29, after the test:** the product owner approved the merge of D25 (PR #146, `18480ce`) and one test brief on `omni-dev` for one test credit. Both were carried out that day.
- **2026-12-29:** the product owner **closed Phase 6** with the three missed targets as a known limit (D26), and approved the pull request that records it and fixes the buying days. Merging it needs separate approval. Phase 7 is not started by this.
- **The first approval (2026-12-03) covers Task 1, the audit and plan, only.** Implementation tasks 2–12 each need their own authorisation. The staging-only and production restrictions remain binding.

## Possible future extension: other model providers (not Phase 6)

Gemini (for example `gemini-4-carbon`), or any other provider, may be evaluated later only under the conditions recorded on 2026-12-03:
- benchmarking on synthetic data only is acceptable in principle;
- real merchant data, or identifiable staging-store data, needs separate data-processing approval first, even for benchmarking;
- production use always needs explicit approval;
- rejecting email, phone and address fields is not anonymisation.

The configuration module and the harness make such an evaluation possible without changing business logic. Nothing in Phase 6 depends on it.

## Release checklist (entries added as tasks land)

- Five Phase 6 migrations are applied at release: generation records, evidence packages, brand voice, the final read and recommendations at every stage. None for attestations (removed, D15) or supporting documents (D18). The gate's own migrations (0070 to 0072) are in `phase-6.5-policy.md`.
  - `0065_generation_records` (Task 3): additive. Apply it before or with the code, which otherwise logs a failed record write per attempt without failing the generation.
  - `0066_brief_evidence_packages` (Task 4): additive (one table, one nullable column). Apply it before or with the code: the brief route calls `brief_evidence_source` and the 10-argument `commit_brief_generation`, so without it every new brief fails with the generic 500, before any model call or charge. Apply to staging only after review and approval. Its down migration deletes the stored packages: once any exist, roll back only with a verified backup and restore path.
  - After 0066, refresh each shop's context (it runs after an import and daily) so discounts carry their scope; until then their applicability is `unknown`.
  - `0073_brand_voice` (Task 9): additive (one table, two functions, one trigger). Apply it **before** the code: the brief route and the settings page read the table, so without it every new brief fails with the generic 500, before any model call or charge. The code before it ignores the table. Its down migration deletes the saved settings and nothing else.
  - `0074_final_read_step` (D21): one more allowed step in the usage log. Apply it **before** the code.
  - `0075_recommendations_every_stage` (D22): replaces two checks on `product_assessments` with wider ones, and adds one optional merchant input (`price_tax_rate`). No row changes. Apply it **before** the code: without it, the assessment of a product with unknown costs, or with an expected loss, cannot be saved. The code before it works with it. Its down migration keeps the recorded assessments and deletes saved tax rates.
- **One environment variable that was never listed:** `CHROMIUM_PACK_URL`. Without it "Download PDF" fails. It predates Phase 6; Task 12 found it. On Node 24 it also needs the fix of 2026-12-29 in `render-pdf.ts`. No private storage prefix or malware scanner: those belonged to Task 8 (D18).
- **The production Anthropic key** must have access to `claude-sonnet-5-6` and `claude-opus-5-6`. Opus 5.6 needs the account's 30-day data retention. Without either model every brief fails, uncharged.
- **Task 6 is QUALITY NOT READY, also after the closure (D26).** Merchant-facing use needs the product owner's decision on that first.
- **The Meta eligibility gate must be in place before the production release.** The active ruleset expires on 7 March 2027.
- Promptfoo and the evaluation containers are dev-only.
