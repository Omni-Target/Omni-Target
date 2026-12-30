/**
 * Shared brief-PDF types + pure helpers, dependency-free so both client code
 * (e.g. the brief modal) and the server-side HTML/PDF renderer can use them.
 */

export interface CreativeHook {
  angle: string;
  visual_cue: string;
  on_screen_text: string;
  primary_text_hook: string;
}

export interface AdvantagePlusGuidance {
  campaign_type:
    | "Advantage+ Shopping Campaign (ASC)"
    | "Manual Sales with Advantage+ Audience";
  optimization_event: "AddToCart" | "InitiateCheckout" | "Purchase";
  optimization_reasoning: string;
  event_evidence?: import("./advantage-plus").EventPlanningEvidence;
  seed_audience_suggestions: {
    age_min: number;
    age_max: number;
    gender: "All" | "Men" | "Women";
    demographic_justification: string;
    seed_interests: string[];
  };
}

export interface ImplementationStep {
  level: "Campaign level" | "Ad set level" | "Ad level";
  title: string;
  instructions: string;
}

export interface CampaignBriefPayload {
  id: string;
  product_title: string;
  product_url: string;
  anchor_sku: string;
  strategy_insight: string;
  creative_direction: string;
  copy: {
    headline: string;
    primary_text: string;
    link_description: string;
    call_to_action: string;
    copywriter_note: string;
  };
  creative_hooks: CreativeHook[];
  advantage_plus_guidance: AdvantagePlusGuidance;
  budget_and_strategy: {
    daily_budget_currency: string;
    daily_budget_amount: number;
    duration_days: number;
    total_test_spend: number;
    ad_sets_count: number;
    revenue_signal_monthly: number;
    aov_signal: number;
    strategy_context: string;
    launch_timing: string;
    best_days_to_run: string[];
  };
  pre_launch_checklist: {
    out_of_stock_count: number;
    warnings: string[];
  };
  implementation_steps: ImplementationStep[];
}

export interface BriefPDFParams {
  storeCountry?: string;
  id?: string;
  brandName: string;
  productName: string;
  productPrice?: number;
  productUrl?: string;
  campaignGoal: string;
  /** When the earliest offer the copy states ends (Phase 6, task 6); null or absent when it states none. */
  offerValidUntil?: string | null;
  /** What the ad leaves out and why, as the brief page shows it (Phase 6, task 6). */
  leftOut?: string[];
  /** The points of Meta's rules that no computer checked, and whether the merchant confirmed them (RA-5). */
  metaChecks?: string[];
  /** Phase 7: false when the brief holds no age range, and the one in `advantage_plus_guidance` is only a place to start. */
  ageSuggested?: boolean;
  /** Phase 7: the buttons this product qualified for when the brief was written. */
  allowedButtons?: string[];
  /** Phase 7: the picture or video of the ad itself, set by the server from the saved brief. Absent: the product's own picture stands in. */
  adPicture?: string | null;
  /** Phase 7: what the check against Meta's rules found. The server takes it from the saved brief, never from the browser. */
  policy?: { decision: "allow" | "allow_with_constraints"; assessed_at: string | null } | null;
  copy: {
    headline: string;
    primaryText: string;
    description: string;
    cta: string;
    copywriterNote: string | null;
  };
  creative_hooks?: CreativeHook[];
  advantage_plus_guidance?: AdvantagePlusGuidance;
  // Legacy targeting field preserved as optional for historical briefs
  targeting?: {
    locations?: { name?: string; city?: string; source?: string }[];
    domestic_locations?: { name?: string; city?: string; source?: string }[];
    international_locations?: { name?: string; city?: string; source?: string }[];
    domestic_budget_formatted?: string;
    international_budget_formatted?: string;
    overseas_demand?: string[];
    age_min?: number;
    age_max?: number;
    gender?: string;
    interests?: string[];
    behaviours?: string[];
    age_reasoning?: string;
    interest_reasoning?: string;
  };
  /** S0.6: the merchant's maximum test budget — the only source of budget amounts. */
  budget_plan?: import("./budget-plan").BudgetPlan;
  /** Phase 4: the engine's recorded recommendation for the brief's product (rendered when present). */
  budget_economics?: import("./brief-economics").BriefEconomics | null;
  /** Phase 5: the product's recorded assessment (readiness, located buyers, channels, Meta-confirmed interests). */
  assessment?: import("./brief-assessment").BriefAssessment | null;
  budget: {
    calculation?: import("./budget-evidence").BudgetCalculation;
    recommended_daily?: number;
    recommended_duration_days?: number;
    reasoning?: string;
    currency?: string;
    currency_symbol?: string;
    tier?: string;
    ad_sets?: number;
    optimization_event?: {
      event: string;
      reasoning: string;
    };
    breakdown?: {
      revenue_based: number;
      aov_based: number;
    };
    goal_adjusted_daily?: number;
    goal_label?: string;
    international_daily?: number;
    international_tier?: string;
    international_budget_formatted?: string;
    international_duration_days?: number;
  };
  timing: {
    peak_days?: string[];
    launch_recommendation?: string;
    reasoning?: string;
  };
  warnings: string[];
  generatedAt: string;
  gatewayInsight?: {
    productDecision?: import("@/lib/store-data").ProductDecisionEvidence;
    currentProductClassification?: string;
    currentProductName?: string;
    currentProductImage?: string;
    bestsellerName?: string;
    topGatewayName?: string;
    isBestsellerGateway?: boolean;
    currentProductVelocity?: number;
    currentProductRepeatRate?: number;
    storeAov?: number | null;
    storeBaseFtb?: number;
    firstTimeBuyerRatio?: number;
    firstTimeBuyerCount?: number;
    uniqueCustomerCount?: number;
    orderCount?: number;
    unitsSold?: number | null;
    revenue?: number | null;
  };
  isNewLaunch?: boolean;
  implementation_steps?: ImplementationStep[];
  pre_launch_checklist?: {
    out_of_stock_count: number;
    warnings: string[];
  };
  decisionEvidence?: {
    analytics_window_days?: number;
    recent_funnel?: import("./store-data").StoreRecentFunnel | null;
    historical_conversion_rate?: number | null;
    historical_cart_to_checkout_rate?: number | null;
    historical_cart_to_order_rate?: number | null;
    unit_cost?: number | null;
    unit_cost_coverage?: "complete" | "partial" | "missing";
    price_less_unit_cost?: number | null;
  };
}

export function pdfFileName(params: BriefPDFParams): string {
  const cleanName = (params.productName || "campaign")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `omni-target-brief-${cleanName || "campaign"}.pdf`;
}
