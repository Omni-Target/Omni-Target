import { formatCurrency } from "@/lib/currency";
import type {
  AiInsights,
  GeneratedCopy,
  StoreInsights,
} from "@/components/campaigns/types";
import type {
  BriefPDFParams,
  CreativeHook,
  AdvantagePlusGuidance,
  ImplementationStep,
} from "@/lib/brief-pdf-types";
import { getAdvantagePlusGuidance } from "@/lib/advantage-plus";
import { getInternationalStrategies } from "@/lib/market-geography";
import { offerValidityText } from "@/lib/offer-validity";
import { OMISSIONS_HEADING } from "@/lib/brief-omissions";
import { META_CHECKS_HEADING } from "@/lib/meta-confirmation";
import { computeBudgetPlan, describeBudgetPlan, type BudgetPlan } from "@/lib/budget-plan";
import { describeBriefEconomics, type BriefEconomics } from "@/lib/brief-economics";
import { assessmentTextLines, describeEventTracking, holdBudgetText, type BriefAssessment } from "@/lib/brief-assessment";

/**
 * The merchant's maximum test budget for this brief (S0.6). Same inputs →
 * same plan on every surface (brief view, PDF, plain text, server save).
 */
export function budgetPlanFor(input: {
  aiInsights: AiInsights | null;
  storeInsights: StoreInsights | null;
  maxTestBudget?: number | null;
  selectedDuration?: number;
}): BudgetPlan {
  return computeBudgetPlan({
    currency: input.storeInsights?.store?.currency || input.aiInsights?.budget?.currency,
    currencySymbol: input.storeInsights?.store?.currency_symbol || input.aiInsights?.budget?.currency_symbol,
    maxTotalBudget: input.maxTestBudget ?? null,
    durationDays: input.selectedDuration,
  });
}

/**
 * Plain-text budget lines (same labels as the PDF budget card): the engine's recorded economics when present. Phase 5: a
 * product that is not ready to advertise has its amounts held.
 */
export function budgetPlanTextLines(plan: BudgetPlan, economics?: BriefEconomics | null, assessment?: BriefAssessment | null): string[] {
  if (economics) {
    const e = holdBudgetText(describeBriefEconomics(economics), assessment);
    const r = e.recommendation;
    return [
      ...(e.warning ? [`${e.warning.title.toUpperCase()}. ${e.warning.text}`] : []),
      ...(r ? [r.label, `Why you see this: ${r.why}`] : []),
      `Verdict: ${e.verdict_label}`,
      ...e.figures.map(([label, value]) => `${label}: ${value}`),
      e.heading,
      `Daily budget: ${e.daily}`,
      `Test budget: ${e.total}`,
      `Test length: ${e.duration}`,
      ...e.reasons.map((reason) => `Why: ${reason}`),
      e.explanation,
      ...(r ? [...r.based_on.map((line) => `Based on: ${line}`), ...r.not_established.map((line) => `Does not tell you: ${line}`), ...r.improves.map((line) => `Would improve it: ${line}`)] : []),
    ];
  }
  const text = holdBudgetText(describeBudgetPlan(plan), assessment);
  return [
    text.heading,
    `Daily cap: ${text.daily}`,
    `Maximum total spend: ${text.total}`,
    `Test length: ${text.duration}`,
    "Ad sets: 1 (your primary domestic market)",
    text.explanation,
  ];
}

export interface BuildBriefPdfPayloadParams {
  generatedAt?: string;
  brandName: string;
  productName: string;
  productPrice?: number;
  goal: string;
  generatedCopy: GeneratedCopy;
  selectedCta: string;
  aiInsights: AiInsights | null;
  storeInsights: StoreInsights | null;
  selectedDuration: number;
  selectedIntlDuration?: number;
  selectedStrategyIndex: number;
  selectedIntlStrategyIndex?: number;
  gatewayInsight: BriefPDFParams["gatewayInsight"] | null;
  isNewLaunch: boolean;
  /** S0.6: the merchant's maximum total test budget (null = not set). */
  maxTestBudget?: number | null;
  /** Phase 4: the engine's recorded economics for the brief's product. */
  economics?: BriefEconomics | null;
  /** Phase 5: the product's recorded assessment; locations and interests come only from it. */
  assessment?: BriefAssessment | null;
  /** Phase 6, task 6: when the earliest offer the copy states ends. */
  offerValidUntil?: string | null;
  /** Phase 6, task 6: what the ad leaves out and why (lib/brief-omissions.ts). */
  leftOut?: readonly string[];
  /** The points of Meta's rules that no computer checked, and that the merchant confirmed them (lib/meta-confirmation.ts). */
  metaChecks?: readonly string[];
}

function usableCreativeHooks(aiInsights: AiInsights | null | undefined): CreativeHook[] {
  const status = aiInsights?.creative_hooks_status ?? aiInsights?.generation_status;
  if (status === "fallback") return [];
  const hooks = aiInsights?.creative_hooks ?? [];
  if (hooks.some((hook) =>
    hook.on_screen_text === "A closer look at the details." ||
    hook.on_screen_text === "Style it your way."
  )) return [];
  return hooks;
}

/** Keeps the approved test-spend envelope constant when the founder changes
 * the test duration in the brief UI. */
export function rescaleDailyBudgetForDuration(
  daily: number | undefined,
  sourceDuration: number | undefined,
  selectedDuration: number,
): number | undefined {
  if (!daily || daily <= 0) return daily;
  const source = sourceDuration && sourceDuration > 0 ? sourceDuration : 14;
  const selected = selectedDuration > 0 ? selectedDuration : source;
  return Math.max(1, Math.round((daily * source) / selected));
}

/**
 * Strips raw internal errors, GraphQL traces, and developer diagnostics from founder-facing notes.
 */
export function sanitizeUserFacingWarnings(warnings: (string | undefined | null)[]): string[] {
  const technicalRegex = /GraphQL|syntax|unavailable:|argument\s+'sortKey'|shopifyqlQuery|access denied|field\s*\(|failed to fetch|scopes?|HTTP\s+\d+|internal error/i;
  return warnings
    .filter((w): w is string => typeof w === "string" && w.trim().length > 0)
    .filter((msg) => !technicalRegex.test(msg))
    .map((msg) => {
      if (msg.includes("Limited product data detected")) {
        return "New or early catalog piece: We've calibrated broad seed audiences to give Meta the room to explore and find your first buyers.";
      }
      if (msg.includes("guest checkout orders lacked customer IDs")) {
        return "Guest checkout activity: Many shoppers bought as guests, which is normal. Repeat buyer trends are measured from registered customer accounts.";
      }
      if (msg.includes("orders lacked city/region details")) {
        return "Nationwide delivery: Some historical orders only listed the country, so ad delivery is calibrated across your full domestic market.";
      }
      return msg;
    });
}

/**
 * Assembles the full {@link BriefPDFParams} payload sent to the PDF renderer,
 * formatted according to Meta Advantage+ architecture. Pure.
 */
export function buildBriefPdfPayload({
  generatedAt,
  brandName,
  productName,
  productPrice: propProductPrice,
  goal,
  generatedCopy,
  selectedCta,
  aiInsights,
  storeInsights,
  selectedDuration,
  selectedIntlDuration,
  selectedStrategyIndex,
  selectedIntlStrategyIndex,
  gatewayInsight,
  isNewLaunch,
  maxTestBudget,
  economics,
  assessment,
  offerValidUntil,
  leftOut = [],
  metaChecks = [],
}: BuildBriefPdfPayloadParams): BriefPDFParams {
  const cp = storeInsights?.products?.find((p) => p.name === productName);
  const finalProductPrice =
    propProductPrice !== undefined
      ? propProductPrice
      : cp?.price
      ? Number(cp.price)
      : undefined;
  let productUrl: string | undefined = undefined;
  if (storeInsights?.store?.domain && cp?.handle) {
    productUrl = `https://${storeInsights.store.domain}/products/${cp.handle}`;
  }

  const monthlyOrders =
    storeInsights?.orders?.orders_last_30_days ?? 0;
  const autoGuidance = getAdvantagePlusGuidance(monthlyOrders, storeInsights?.prespend?.analytics?.recent_funnel);

  const advantage_plus_guidance: AdvantagePlusGuidance = {
    campaign_type: autoGuidance.campaign_type,
    optimization_event: autoGuidance.optimization_event,
    optimization_reasoning: autoGuidance.default_reasoning,
    event_evidence: autoGuidance.event_evidence,
    seed_audience_suggestions: aiInsights?.advantage_plus_guidance?.seed_audience_suggestions ?? {
        age_min: aiInsights?.targeting?.age_min ?? 25,
        age_max: aiInsights?.targeting?.age_max ?? 44,
        gender:
          aiInsights?.targeting?.gender === "female" ||
          aiInsights?.targeting?.gender === "Women"
            ? "Women"
            : aiInsights?.targeting?.gender === "male" ||
              aiInsights?.targeting?.gender === "Men"
            ? "Men"
            : "All",
        demographic_justification:
          aiInsights?.targeting?.age_reasoning ||
          "Targeting broad age and gender gives Meta the flexibility to find your best buyers across your whole audience.",
        seed_interests: aiInsights?.targeting?.interests ?? [],
    },
  };

  const creative_hooks = usableCreativeHooks(aiInsights);

  const warnings = (() => {
    const cp = storeInsights?.products?.find((p) => p.name === productName);
    const descLength = cp?.description?.trim().length ?? 0;
    const tagCount = cp?.tags?.length ?? 0;
    const orderCount = cp?.order_count ?? cp?.units_sold ?? 0;
    const storeOrderCount =
      storeInsights?.orders?.order_count ??
      storeInsights?.orders?.orders_last_30_days ??
      0;
    const rawWarnings = [
      ...(aiInsights?.warnings ?? []),
      ...(storeInsights?.data_quality?.warnings ?? []),
    ];
    const w = sanitizeUserFacingWarnings([...new Set(rawWarnings)]);
    if (
      descLength < 30 ||
      tagCount < 2 ||
      orderCount < 5 ||
      storeOrderCount < 20
    ) {
      const warningMsg =
        "Limited product data detected — review seed suggestions before launching.";
      if (!w.includes(warningMsg)) w.push(warningMsg);
    }
    return w;
  })();

  const seedSuggestions = advantage_plus_guidance?.seed_audience_suggestions || {
    age_min: aiInsights?.targeting?.age_min ?? 25,
    age_max: aiInsights?.targeting?.age_max ?? 44,
    gender: "All" as const,
    demographic_justification:
      aiInsights?.targeting?.age_reasoning ||
      "Targeting broad age and gender gives Meta the flexibility to find your best buyers across your whole audience.",
    seed_interests: aiInsights?.targeting?.interests ?? [],
  };

  const implementation_steps: ImplementationStep[] = [
    {
      level: "Campaign level",
      title: "Create Campaign & Objective",
      instructions: advantage_plus_guidance.campaign_type.includes("ASC")
        ? "In Meta Ads Manager, click Create, select the Sales objective, and choose Advantage+ Shopping Campaign (ASC) for full automated catalog delivery."
        : "In Meta Ads Manager, click Create, select the Sales objective, and choose Manual Sales Campaign to enable Advantage+ Audience with seed controls.",
    },
    {
      level: "Ad set level",
      title: "Target Audience & Conversion Setup",
      instructions: `Before publishing, confirm that Purchase is active and receiving recent website events in Meta Events Manager. If verified, set Website conversion to Purchase. In Audience controls, enable Advantage+ Audience and set target audience to ${seedSuggestions.gender === "All" ? "Men & Women" : seedSuggestions.gender} (ages ${seedSuggestions.age_min}–${seedSuggestions.age_max}) with suggested interest hints.`,
    },
    {
      level: "Ad level",
      title: "Creative Assets & Hook Deployment",
      instructions:
        "Upload a creative variation for each creative hook. Paste the primary text, headline, and link description, applying the visual cue and on-screen text overlays.",
    },
  ];

  const intlStrategies =
    aiInsights?.budget?.international_strategies ||
    getInternationalStrategies(aiInsights?.budget?.currency || "USD");
  const selectedIntlStrategy =
    intlStrategies[selectedIntlStrategyIndex ?? 1] || intlStrategies[1];
  const intlDaily = selectedIntlStrategy?.daily;
  const intlTier = selectedIntlStrategy?.label;
  const curr = aiInsights?.budget?.currency || "USD";
  const sym = aiInsights?.budget?.currency_symbol;
  const intlBudgetFormatted = intlDaily
    ? `${formatCurrency(intlDaily, curr, sym)}/day`
    : undefined;
  const sourceDuration = aiInsights?.budget?.recommended_duration_days ?? 14;
  const selectedStrategyDaily =
    aiInsights?.budget?.strategies?.[selectedStrategyIndex]?.daily ??
    aiInsights?.budget?.recommended_daily;

  return {
    // S0.6: the template renders budget amounts only from this plan.
    budget_plan: budgetPlanFor({ aiInsights, storeInsights, maxTestBudget, selectedDuration }),
    budget_economics: economics ?? null,
    assessment: assessment ?? null,
    brandName,
    storeCountry: storeInsights?.store?.country,
    productName,
    productPrice: finalProductPrice,
    productUrl,
    campaignGoal: goal,
    offerValidUntil: offerValidUntil ?? null,
    leftOut: [...leftOut],
    metaChecks: [...metaChecks],
    copy: {
      headline: generatedCopy.headline,
      primaryText: generatedCopy.primaryText,
      description: generatedCopy.description,
      cta: selectedCta || generatedCopy.cta,
      copywriterNote: generatedCopy.copywriterNote || null,
    },
    creative_hooks,
    advantage_plus_guidance,
    implementation_steps,
    targeting: {
      ...(aiInsights?.targeting ?? {
        locations: [],
        age_min: seedSuggestions.age_min,
        age_max: seedSuggestions.age_max,
        gender: seedSuggestions.gender,
        interests: seedSuggestions.seed_interests,
      }),
      international_budget_formatted: intlBudgetFormatted,
    },
    budget: {
      ...(aiInsights?.budget ?? {}),
      recommended_duration_days: selectedDuration,
      international_duration_days: selectedIntlDuration ?? selectedDuration,
      recommended_daily: selectedStrategyDaily,
      calculation: aiInsights?.budget?.calculation
        ? {
            ...aiInsights.budget.calculation,
            baseline_duration_days: selectedDuration,
            baseline_daily: aiInsights.budget.calculation.baseline_daily,
          }
        : undefined,
      international_daily: intlDaily,
      international_tier: intlTier,
      international_budget_formatted: intlBudgetFormatted,
      goal_adjusted_daily: aiInsights?.budget
        ? Math.round(
            (selectedStrategyDaily ?? 0) *
              (aiInsights.budget.ad_sets || 1) *
              (aiInsights.budget.breakdown?.goal_multipliers?.[goal] ?? 1)
          )
        : undefined,
      goal_label:
        (aiInsights?.budget?.breakdown?.goal_multipliers?.[goal] ?? 1) !== 1
          ? goal.toLowerCase()
          : undefined,
      tier:
        aiInsights?.budget?.strategies?.[selectedStrategyIndex]?.label ??
        aiInsights?.budget?.tier,
      reasoning:
        aiInsights?.budget
          ? (() => {
              const strategies = aiInsights.budget.strategies || [];
              const currentStrategy =
                strategies[selectedStrategyIndex] ||
                strategies[1] ||
                strategies[0] ||
                { daily: aiInsights.budget.recommended_daily || 0, label: "Sweet Spot" };
              const baseDaily = currentStrategy.daily || 0;
              const goalMult =
                aiInsights.budget.breakdown?.goal_multipliers?.[goal] ?? 1;
              const adjustedPerAdSet = Math.round(baseDaily * goalMult);
              const originalDaily = aiInsights.budget.recommended_daily;
              const curr = aiInsights.budget.currency || "USD";
              const sym = aiInsights.budget.currency_symbol;
              let res = aiInsights.budget.reasoning;
              if (originalDaily && originalDaily !== adjustedPerAdSet) {
                const oldStr = formatCurrency(
                  originalDaily,
                  curr,
                  sym
                );
                const newStr = formatCurrency(
                  adjustedPerAdSet,
                  curr,
                  sym
                );
                res = res.replace(oldStr, newStr);
              }
              if (res) {
                if (finalProductPrice && finalProductPrice > 0) {
                  const formattedProductPrice = formatCurrency(Math.round(finalProductPrice), curr, sym);
                  res = res.replace(
                    /Calibrated for your product's [^ ]+ price point:/i,
                    `Calibrated for your product's ${formattedProductPrice} price point:`
                  );
                }
                const rawIntlLocs = (
                  aiInsights.targeting?.international_locations && aiInsights.targeting.international_locations.length > 0
                    ? aiInsights.targeting.international_locations
                    : aiInsights.targeting?.locations || []
                );
                if (rawIntlLocs.length > 0) {
                  const displayedIntlCityNames = rawIntlLocs
                    .map((l) => (l.name || l.city || "").split(",")[0].trim())
                    .filter(Boolean)
                    .slice(0, 4)
                    .join(" · ");
                  if (displayedIntlCityNames) {
                    res = res.replace(
                      /Should you ever wish to (?:explore international demand|test overseas sales) in [^,]+,/i,
                      `Should you ever wish to test overseas sales in ${displayedIntlCityNames},`
                    );
                  }
                }
                const effectiveIntl =
                  intlBudgetFormatted ||
                  (intlDaily
                    ? `${formatCurrency(intlDaily, curr, sym)}/day`
                    : "");
                if (effectiveIntl) {
                  res = res.replace(
                    /launch a separate overseas ad set at [^.)]+(?:\([^)]*\))?/gi,
                    `launch a separate overseas ad set at ${effectiveIntl}`
                  );
                }
              }
              return res;
            })()
          : aiInsights?.budget?.reasoning,
    } as BriefPDFParams["budget"],
    timing: {
      ...((aiInsights?.timing as BriefPDFParams["timing"]) ?? {}),
      peak_days:
        aiInsights?.timing?.peak_days && aiInsights.timing.peak_days.length > 0
          ? aiInsights.timing.peak_days
          : storeInsights?.orders?.peak_days && storeInsights.orders.peak_days.length > 0
          ? storeInsights.orders.peak_days
          : undefined,
    } as BriefPDFParams["timing"],
    warnings,
    pre_launch_checklist: {
      out_of_stock_count:
        storeInsights?.catalog?.out_of_stock_count ??
        storeInsights?.products?.filter((p) => p.in_stock === false).length ??
        0,
      warnings,
    },
    decisionEvidence: {
      analytics_window_days: storeInsights?.prespend?.analytics?.window_days,
      recent_funnel: storeInsights?.prespend?.analytics?.recent_funnel,
      historical_conversion_rate:
        storeInsights?.prespend?.analytics?.conversion_rate,
      unit_cost: cp?.unit_cost,
      unit_cost_coverage: cp?.unit_cost_coverage,
      price_less_unit_cost: cp?.price_less_unit_cost,
    },
    generatedAt: new Date(generatedAt || Date.now()).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
    }),
    gatewayInsight: gatewayInsight ?? undefined,
    isNewLaunch,
  };
}

export interface BuildBriefTextParams {
  generatedCopy: GeneratedCopy;
  selectedCta: string;
  aiInsights: AiInsights | null;
  storeInsights: StoreInsights | null;
  goal: string;
  selectedStrategyIndex: number;
  selectedIntlStrategyIndex?: number;
  selectedDuration: number;
  selectedIntlDuration?: number;
  gatewayInsight?: BriefPDFParams["gatewayInsight"] | null;
  /** S0.6: the merchant's maximum total test budget (null = not set). */
  maxTestBudget?: number | null;
  /** Phase 4: the engine's recorded economics for the brief's product. */
  economics?: BriefEconomics | null;
  /** Phase 5: the product's recorded assessment; locations and interests come only from it. */
  assessment?: BriefAssessment | null;
  /** Phase 6, task 6: when the earliest offer the copy states ends. */
  offerValidUntil?: string | null;
  /** Phase 6, task 6: what the ad leaves out and why (lib/brief-omissions.ts). */
  leftOut?: readonly string[];
  /** The points of Meta's rules that no computer checked, and that the merchant confirmed them (lib/meta-confirmation.ts). */
  metaChecks?: readonly string[];
}

/** Builds the plain-text campaign brief copied to the clipboard. Pure. */
export function buildBriefText({
  generatedCopy,
  selectedCta,
  aiInsights,
  storeInsights,
  selectedDuration,
  gatewayInsight,
  maxTestBudget,
  economics,
  assessment,
  offerValidUntil,
  leftOut = [],
  metaChecks = [],
}: BuildBriefTextParams): string {
  const monthlyOrders =
    storeInsights?.orders?.orders_last_30_days ?? 0;
  const autoGuidance = getAdvantagePlusGuidance(monthlyOrders, storeInsights?.prespend?.analytics?.recent_funnel);
  const guidance = {
    campaign_type: autoGuidance.campaign_type,
    optimization_event: autoGuidance.optimization_event,
    optimization_reasoning: autoGuidance.default_reasoning,
    event_evidence: autoGuidance.event_evidence,
    seed_audience_suggestions: aiInsights?.advantage_plus_guidance?.seed_audience_suggestions ?? {
      age_min: aiInsights?.targeting?.age_min ?? 25,
      age_max: aiInsights?.targeting?.age_max ?? 44,
      gender: (aiInsights?.targeting?.gender as "All" | "Men" | "Women") || "All",
      demographic_justification: "Broad demographic exploration for Advantage+.",
      seed_interests: aiInsights?.targeting?.interests ?? [],
    },
  };

  const hooks = usableCreativeHooks(aiInsights);
  const assessed = assessment ? assessmentTextLines(assessment) : null;
  const offerValidity = offerValidityText(offerValidUntil);

  const hooksSection =
    hooks.length > 0
      ? [
          "── CREATIVE HOOKS (ADVANTAGE+) ──",
          ...hooks.flatMap((h, i) => [
            `Hook ${i + 1} [${h.angle}]:`,
            `  Visual Cue: ${h.visual_cue}`,
            `  On-Screen Text: "${h.on_screen_text}"`,
            `  Opening Hook: "${h.primary_text_hook}"`,
            "",
          ]),
        ]
      : [];

  const isGateway = gatewayInsight?.currentProductClassification === "Gateway";
  const productDecision = gatewayInsight?.productDecision;
  const tracking = describeEventTracking(guidance.optimization_event, assessment);

  const productRoleSection = productDecision
    ? (() => {
        const roleLabel =
          productDecision.role === "Gateway"
            ? "Gateway Product"
            : productDecision.role === "Consideration"
              ? "Repeat Favorite"
              : productDecision.role === "Hybrid"
                ? "Proven Seller"
                : productDecision.role;

        const roleExplanation =
          productDecision.role === "Gateway"
            ? `${productDecision.first_order_count} of ${productDecision.identified_first_orders} identified first orders contained this product, compared with ${productDecision.later_order_count} of ${productDecision.identified_later_orders} later orders.`
            : productDecision.role === "Consideration"
              ? `Customers frequently pick this in later orders (${productDecision.later_order_count} repeat orders)—ideal for retargeting.`
              : productDecision.role === "Hybrid"
                ? `Popular with both first-time (${productDecision.first_order_count}) and returning customers (${productDecision.later_order_count}).`
                : productDecision.role_reason;

        const readinessLabel =
          productDecision.test_readiness === "planning_candidate"
            ? "Planning candidate (review fees and fulfillment before setting budget)"
            : productDecision.test_readiness === "review"
              ? `Review before spend: ${productDecision.readiness_reasons.join(" ")}`
              : "Out of stock (Restock before launching ads)";

        const followUpLabel =
          productDecision.follow_up_60d.repeat_rate === null
            ? "Recent customer cohort maturing (60-day window in progress)"
            : `${productDecision.follow_up_60d.buyers_with_another_order} of ${productDecision.follow_up_60d.eligible_first_order_buyers} buyers (${Math.round(productDecision.follow_up_60d.repeat_rate * 100)}%) returned to order again within 60 days.`;

        const vipRatio = productDecision.high_value_entry
          ? Math.round((productDecision.high_value_entry.high_value_first_buyers_with_product / productDecision.high_value_entry.high_value_buyers) * 100)
          : 0;
        const overallRatio = productDecision.high_value_entry
          ? Math.round((productDecision.high_value_entry.all_first_buyers_with_product / productDecision.high_value_entry.eligible_first_buyers) * 100)
          : 0;

        return [
          `PRODUCT ROLE: ${roleLabel} — ${roleExplanation}`,
          `TEST READINESS: ${readinessLabel}`,
          `60-DAY BUYER FOLLOW-UP: ${followUpLabel}`,
          ...(productDecision.high_value_entry ? [`VIP CUSTOMER MAGNET: ${productDecision.high_value_entry.high_value_first_buyers_with_product} of top ${productDecision.high_value_entry.high_value_buyers} spenders (${vipRatio}%) started with this product (vs ${overallRatio}% of shoppers overall). When customers buy this first, they tend to stick around and spend the most.`] : []),
          ...(productDecision.return_evidence?.processed_return_rate != null ? [`RETURN EVIDENCE: ${productDecision.return_evidence.processed_return_units} of ${productDecision.return_evidence.eligible_units} orders returned (${Math.round(productDecision.return_evidence.processed_return_rate * 100)}%).${(productDecision.return_evidence.refunded_units ?? 0) > 0 ? ` ${productDecision.return_evidence.refunded_units} refunded separately.` : ""}${productDecision.return_evidence.processed_return_units === 0 ? " Safe to test without return risk." : ""}`] : ["RETURN EVIDENCE: Unavailable or insufficient eligible units."]),
          "",
        ];
      })()
    : isGateway
      ? [
          "PRODUCT ROLE: Gateway Product — Top choice for winning first-time customer orders",
          "",
        ]
      : [];

  return [
    "═══ META ADVANTAGE+ CAMPAIGN BRIEF ═══",
    "",
    ...productRoleSection,
    "HEADLINE:",
    generatedCopy.headline,
    "",
    "PRIMARY TEXT:",
    generatedCopy.primaryText,
    "",
    ...(generatedCopy.description ? ["DESCRIPTION:", generatedCopy.description, ""] : []),
    "CTA: " + (selectedCta || generatedCopy.cta),
    "",
    ...(offerValidity ? [offerValidity, ""] : []),
    ...(leftOut.length ? [`${OMISSIONS_HEADING.toUpperCase()}:`, ...leftOut.map((line) => `- ${line}`), ""] : []),
    ...(metaChecks.length ? [`${META_CHECKS_HEADING.toUpperCase()}:`, ...metaChecks.map((line) => `- ${line}`), ""] : []),
    ...hooksSection,
    "── TARGET AUDIENCE & CAMPAIGN SETTINGS ──",
    `Campaign Type: ${guidance.campaign_type}`,
    `Optimization Event: ${guidance.optimization_event}`,
    `Optimization Strategy: ${guidance.optimization_reasoning}`,
    `${tracking.label}. ${tracking.text}`,
    `AI-Suggested Age (not customer data): ${guidance.seed_audience_suggestions?.age_min ?? 25} — ${guidance.seed_audience_suggestions?.age_max ?? 44}`,
    `AI-Suggested Gender (not customer data): ${guidance.seed_audience_suggestions?.gender ?? "All"}`,
    // Phase 5: a brief with a recorded assessment shows only its located buyers, channels and Meta-confirmed interests.
    // Briefs saved before it keep the AI's suggestions they stored.
    ...(assessed
      ? assessed.targeting
      : [`Suggested Interests (AI Starting Hints): ${(guidance.seed_audience_suggestions?.seed_interests ?? []).join(", ") || "None suggested"}`,
        aiInsights?.targeting?.locations && aiInsights.targeting.locations.length > 0
          ? `Locations: ${aiInsights.targeting.locations.map((l) => l.name || l.city || "").filter(Boolean).join(", ") || "Set manually in Meta Ads Manager"}`
          : "Locations: Set manually in Meta Ads Manager"]),
    "",
    ...(assessed ? ["── READY TO ADVERTISE? ──", ...assessed.readiness, ""] : []),
    "── BUDGET ──",
    // S0.6: the merchant's own maximum test budget is the only budget shown;
    // wording comes from describeBudgetPlan() so it matches the brief and PDF.
    ...budgetPlanTextLines(budgetPlanFor({ aiInsights, storeInsights, maxTestBudget, selectedDuration }), economics, assessment),
    "",
    "── TIMING ──",
    storeInsights?.orders?.peak_days &&
    storeInsights.orders.peak_days.length > 0
      ? `Best days: ${storeInsights.orders.peak_days.join(", ")}`
      : "No timing data yet",
    "",
    "Generated by Omni Target",
  ].join("\n");
}
