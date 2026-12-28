// Pinned Anthropic prices (D12). Read 2026-12-03 from the Claude API reference: Sonnet 5 at $2 input and $10 output per
// million tokens; prompt-cache writes cost 1.25x input for the 5-minute TTL and 2x for the 1-hour TTL; cache reads 0.1x.
// Sonnet 5.6 at $2 and $10, and Opus 5.6 at $4 and $20, read 2026-12-28: the same cache-write multiples, and cache reads at 0.05x.
// A model missing from this table cannot be called: the spend guard refuses it (fail closed).
import { INPUT_RESERVATION_FACTOR, INPUT_RESERVATION_PAD_TOKENS } from "../config.mjs";

export const PRICE_TABLE = Object.freeze({
  version: "anthropic-2026-12-28",
  source: "Claude API reference (models and prompt-caching pages), read 2026-12-03 and 2026-12-28",
  // US dollars per million tokens. Multiplying by a token count gives micro-dollars directly.
  models: Object.freeze({
    "claude-sonnet-5": Object.freeze({ input: 2.0, output: 10.0, cache_write_5m: 2.5, cache_write_1h: 4.0, cache_read: 0.2 }),
    "claude-sonnet-5-6": Object.freeze({ input: 2.0, output: 10.0, cache_write_5m: 2.5, cache_write_1h: 4.0, cache_read: 0.1 }),
    "claude-opus-5-6": Object.freeze({ input: 4.0, output: 20.0, cache_write_5m: 5.0, cache_write_1h: 8.0, cache_read: 0.2 }),
  }),
});

export class PriceUnavailableError extends Error {
  constructor(model) {
    super(`No pinned price for model "${model}"`);
    this.name = "PriceUnavailableError";
  }
}

export function priceFor(model) {
  const price = PRICE_TABLE.models[model];
  if (!price) throw new PriceUnavailableError(model);
  return price;
}

/** Worst case before a call: counted input at the dearest input-side rate, plus the whole output cap (thinking included). */
export function reservationMicros(model, inputTokens, maxOutputTokens) {
  if (!Number.isInteger(inputTokens) || inputTokens < 0) throw new Error("input token count unavailable");
  if (!Number.isInteger(maxOutputTokens) || maxOutputTokens <= 0) throw new Error("max_tokens unavailable");
  const price = priceFor(model);
  const inputRate = Math.max(price.input, price.cache_write_5m, price.cache_write_1h);
  const inputTokensReserved = Math.ceil(inputTokens * INPUT_RESERVATION_FACTOR) + INPUT_RESERVATION_PAD_TOKENS;
  return Math.ceil(inputTokensReserved * inputRate + maxOutputTokens * price.output);
}

/**
 * What a completed call cost, from the usage the API reported. Cache writes without a TTL breakdown are priced at the
 * 1-hour rate, the dearer of the two, so settlement never understates.
 */
export function billedMicros(model, usage) {
  const price = priceFor(model);
  const n = (value) => (Number.isFinite(value) && value > 0 ? value : 0);
  const creation = usage?.cache_creation;
  const write5m = n(creation?.ephemeral_5m_input_tokens);
  const write1h = n(creation?.ephemeral_1h_input_tokens);
  const writeTotal = n(usage?.cache_creation_input_tokens);
  const writeUnsplit = Math.max(0, writeTotal - write5m - write1h);
  return Math.ceil(
    n(usage?.input_tokens) * price.input
      + write5m * price.cache_write_5m
      + (write1h + writeUnsplit) * price.cache_write_1h
      + n(usage?.cache_read_input_tokens) * price.cache_read
      + n(usage?.output_tokens) * price.output,
  );
}
