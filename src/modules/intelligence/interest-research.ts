import { META_API_VERSION } from "@/lib/meta-api";
import { createLogger } from "@/platform/logger";
import {
  decideInterests, interestInputs, isTokenRefused, presentInterests, reuseDecision, runInterestResearch,
  type InterestEvidence, type InterestInputs, type InterestOutput, type InterestPresentation, type MetaAnswer, type MetaRequest,
  type ReuseReason, type StoredInterestResearch,
} from "./interests";
import { metaInterestAsker } from "./meta-interest-search";

/**
 * Meta interest research for a shop's products (Phase 5, task 7). For each product: its evidence seeds (interests.ts); the
 * stored research when it is recent and its evidence unchanged; otherwise Meta is asked (read only) and the run recorded.
 * Research older than 30 days is verified again before anything is shown. The merchant's own connected Meta token is
 * used when there is one, else the app token, and the token used is recorded. Callers (briefs, the planner) are
 * switched to this in task 8.
 */
const log = createLogger({ module: "interest-research" });

export interface InterestSearchToken { kind: "merchant" | "app"; token: string }
/** A research run as recorded (record_product_interest_research, 0063). */
export interface NewInterestResearch {
  product_id: number; rules_version: number; api_version: string; token_kind: "merchant" | "app"; status: InterestOutput["status"];
  researched_at: string; inputs: InterestInputs; answers: MetaAnswer[]; output: InterestOutput;
}
export interface InterestResearchPorts {
  evidence(shopKey: number, productIds: number[]): Promise<InterestEvidence>;
  latest(shopKey: number, productIds: number[]): Promise<StoredInterestResearch[]>;
  record(shopKey: number, research: NewInterestResearch, requestedBy: string): Promise<string>;
  /** The tokens to search with, in order of preference: the merchant's, then the app's. */
  tokens(shopKey: number): Promise<InterestSearchToken[]>;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}
export interface ProductInterestResearch {
  product_id: number;
  /** The research shown: newly recorded, or reused. Null when none could be made. */
  research_id: string | null;
  reused: boolean;
  reason: ReuseReason | "not_researched" | "unavailable";
  presentation: InterestPresentation;
  /** What the presentation was made from, for a product assessment to record (task 8): the inputs, and the research run shown. */
  inputs: InterestInputs;
  research: (Pick<StoredInterestResearch, "output" | "researched_at" | "token_kind"> & { id: string }) | null;
  /** Why no research is shown, when none is (search unavailable or not answering). */
  unavailable: string | null;
}

/** Products researched per call: each can take up to a dozen requests to Meta. */
export const MAX_PRODUCTS_PER_CALL = 25;

export async function researchProductInterests(ports: InterestResearchPorts, shopKey: number, productIds: number[],
  options: { requestedBy: string; hypotheses?: Record<number, string[]> }): Promise<ProductInterestResearch[]> {
  const now = ports.now ?? (() => new Date());
  const ids = [...new Set(productIds)].slice(0, MAX_PRODUCTS_PER_CALL);
  const [evidence, stored] = await Promise.all([ports.evidence(shopKey, ids), ports.latest(shopKey, ids)]);
  let tokens: InterestSearchToken[] | null = null;
  // Answers are shared across this call's products (many products search the same terms), per token.
  const cache = new Map<string, Promise<MetaAnswer>>();
  const askerFor = (t: InterestSearchToken) => {
    const ask = metaInterestAsker(t.token, { fetchImpl: ports.fetchImpl, now });
    return (request: MetaRequest) => {
      const key = `${t.kind}:${JSON.stringify(request)}`;
      if (!cache.has(key)) cache.set(key, ask(request));
      return cache.get(key)!;
    };
  };

  const results: ProductInterestResearch[] = [];
  for (const product of evidence.products) {
    const inputs = interestInputs(product, evidence.store_median_price, options.hypotheses?.[product.product_id]);
    if (inputs.not_researched) {
      results.push({ product_id: product.product_id, research_id: null, reused: false, reason: "not_researched", presentation: presentInterests(inputs, null, now()),
        inputs, research: null, unavailable: null });
      continue;
    }
    const prior = stored.find((s) => s.product_id === product.product_id) ?? null;
    const decision = reuseDecision(prior, inputs, now());
    if (decision.reuse && prior) {
      results.push({ product_id: product.product_id, research_id: prior.id, reused: true, reason: "fresh", presentation: presentInterests(inputs, prior, now()),
        inputs, research: { id: prior.id, output: prior.output, researched_at: prior.researched_at, token_kind: prior.token_kind }, unavailable: null });
      continue;
    }
    tokens ??= await ports.tokens(shopKey);
    if (!tokens.length) {
      const unavailable = "Meta interest search is not available: the shop has no Meta connection and no app credentials are set.";
      results.push({ product_id: product.product_id, research_id: null, reused: false, reason: "unavailable",
        presentation: presentInterests(inputs, null, now(), unavailable), inputs, research: null, unavailable });
      continue;
    }
    let research: NewInterestResearch | null = null;
    for (const token of [...tokens]) {
      const researchedAt = now().toISOString();
      const answers = await runInterestResearch(inputs, askerFor(token));
      // A refused token (expired, revoked) answers nothing: the next token is tried, for this and later products.
      if (answers.length && answers.every(isTokenRefused) && tokens.length > 1) {
        log.warn("Meta refused the interest-search token; trying the next", { shopKey, tokenKind: token.kind, code: answers[0].error?.code ?? null });
        tokens = tokens.filter((t) => t !== token);
        continue;
      }
      if (!answers.some((a) => a.ok)) {
        log.warn("Meta interest search did not answer", { shopKey, productId: product.product_id, tokenKind: token.kind, code: answers[0]?.error?.code ?? null });
        break;
      }
      const output = decideInterests(inputs, answers);
      research = { product_id: product.product_id, rules_version: inputs.rules_version, api_version: META_API_VERSION, token_kind: token.kind,
        status: output.status, researched_at: researchedAt, inputs, answers, output };
      break;
    }
    if (!research) {
      const unavailable = "Meta's interest search did not answer; nothing is shown until it does.";
      results.push({ product_id: product.product_id, research_id: null, reused: false, reason: "unavailable",
        presentation: presentInterests(inputs, null, now(), unavailable), inputs, research: null, unavailable });
      continue;
    }
    const id = await ports.record(shopKey, research, options.requestedBy);
    log.info("Interest research recorded", { shopKey, productId: product.product_id, tokenKind: research.token_kind, status: research.status,
      reason: decision.reason, requests: research.answers.length, verified: research.output.terms.filter((t) => t.outcome === "verified").length });
    results.push({ product_id: product.product_id, research_id: id, reused: false, reason: decision.reason, presentation: presentInterests(inputs, research, now()),
      inputs, research: { id, output: research.output, researched_at: research.researched_at, token_kind: research.token_kind }, unavailable: null });
  }
  return results;
}
