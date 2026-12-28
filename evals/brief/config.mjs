// Phase 6 evaluation harness: one place for the limits, versions and network rules that the stages share.
// Nothing here is a secret. Credentials come only from the environment of the stage that needs them.

export const DATASET_VERSION = "phase6-brief-v1";
// task4: the run stage sends the task 4 request (productId; the description as the merchant's notes), not product facts.
// task5: the four steps answer in structured JSON, and the case's product is published, so it qualifies for Shop Now.
// task6: the merchant-led prompts, one correction for the copy and the hooks together, and claims checked by the app.
// task6-v2: the same request and dataset, with claim rules 2 and the prompt wording that goes with them.
// performance-step3: the same again, with claim rules 3 and a correction that may keep a plain line; thinking on or off.
// closeout: claim rules 4 and the brand voice; each case may name a voice and the limits of Meta's rules.
// short-instructions: about half the fixed instructions, and no store records the answer does not use (D20); every step on Sonnet 5.6 (D21).
// final-read: the same again, and Opus 5.6 reads every finished ad once (D21).
export const EVAL_CONFIG_VERSION = "phase6-final-read";

// D4 and D12: hard limits, in micro-US-dollars (1 USD = 1,000,000).
export const MICROS_PER_USD = 1_000_000;
export const PHASE_LIMIT_MICROS = 150 * MICROS_PER_USD;
export const RUN_LIMIT_MICROS = 25 * MICROS_PER_USD;
export const TASK_ALLOCATIONS_MICROS = Object.freeze({
  task2: 10 * MICROS_PER_USD,
  task5: 5 * MICROS_PER_USD,
  task6: 10 * MICROS_PER_USD,
  // The repeat of Check B and its probes: $5 for both together, retries included (product owner, 2026-12-27).
  task6_repeat: 5 * MICROS_PER_USD,
  // Copy without thinking: $1.70 for every run together, failed calls and retries included (product owner, 2026-12-27).
  step3_thinking: 1.7 * MICROS_PER_USD,
  // The one evaluation that closes Phase 6: $2.50 for the whole run, failed calls and retries included. Proposed: nothing is
  // spent from it before the product owner approves it (`ledger allocate`).
  closeout: 2.5 * MICROS_PER_USD,
  task9: 5 * MICROS_PER_USD,
  task10: 5 * MICROS_PER_USD,
  task11: 50 * MICROS_PER_USD,
  task12: 25 * MICROS_PER_USD,
});
export const CONSECUTIVE_FAILURE_LIMIT = 3;

// Reservation margin on the counted input, so a small gap between count_tokens and billing cannot exceed a reservation.
export const INPUT_RESERVATION_FACTOR = 1.1;
export const INPUT_RESERVATION_PAD_TOKENS = 64;

// The runner never lets one model call outlive the brief route's own limit (maxDuration = 180 s).
export const CALL_TIMEOUT_MS = 180_000;
export const RUN_CONCURRENCY = 3;

// The two staging test stores (already named in the runbooks). Prepare refuses any database that holds other shops.
export const TEST_SHOP_DOMAINS = Object.freeze(["omni-dev-zyvisrxh.myshopify.com", "omni-beta.myshopify.com"]);
export const STAGING_CASES_PER_SHOP = 6;

// D11: each stage's only permitted destination.
export const ALLOWED = Object.freeze({
  prepare: { host: "aws-0-eu-west-1.pooler.supabase.com", port: 5432 },
  run: { host: "api.anthropic.com", port: 443 },
  score: null,
});

export const NODE_IMAGE = "node@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f"; // node:24-bookworm-slim
