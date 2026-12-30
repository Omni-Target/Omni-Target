/**
 * What the whole-shop check page reads of the answer to POST /api/meta/recommendation. The full answer is defined where it is made
 * (modules/meta-recommendation/orchestrator.ts), whose test holds this shape against it. Client-safe.
 */
export type MetaState =
  | "not_checked" | "recommendable" | "recommendable_with_limits" | "recommendable_after_review" | "limits_not_supported"
  | "needs_information" | "requirement_outstanding" | "not_covered" | "prohibited";

export interface CheckedProduct {
  product_id: string;
  rank: number;
  /** Why the merchant should look at it first; empty for a product that is ready to be tested. */
  review_reasons: string[];
  /** Where it stopped; null when it got through all three. */
  stopped_at: "economics" | "readiness" | "policy" | null;
  economics: { verdict: string | null; reasons: string[] };
  readiness?: { status: "READY" | "NEEDS_ATTENTION" | "NOT_READY"; blocking_checks: string[] } | null;
  meta: { state: MetaState; reason?: string };
}

export interface MetaRecommendationAnswer {
  coverage: { snapshot_products: number; catalogue_products: number | null; candidates_total: number };
  /** Only these may be called recommended. */
  recommendations: Array<{ product_id: string; rank: number }>;
  products: CheckedProduct[];
  next_cursor: string | null;
}
