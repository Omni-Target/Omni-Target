import type {
  StoreProductCoverage,
  ProductDecisionEvidence,
  StoreAcquisitionMomentum,
  StoreFirstOrderEconomics,
  StoreProductElectionScore,
  StoreProductReturnEvidence,
  StoreVariantStockCoverage,
} from "./store-data";
import type { BuyerOutcomes } from "./buyer-outcomes";
import { variantSellable } from "./inventory";

/**
 * The gateway-role rule's version (Phase 6, task 4): the `logic_version` each product decision carries. Naming it does
 * not change the rule; a change to how the role is decided must raise it.
 */
export const GATEWAY_RULE_VERSION = 2 as const;

const DAY_MS = 24 * 60 * 60 * 1000;
const SIXTY_DAYS_MS = 60 * DAY_MS;
const HALF_LIFE_DAYS = 90;

export interface DecisionOrder {
  id: number;
  created_at: string;
  total_price?: string | number;
  subtotal_price?: string | number;
  current_subtotal_price?: string | number;
  customer?: { id: number; orders_count?: number; created_at?: string };
  line_items?: Array<{
    product_id: number;
    variant_id?: number;
    quantity?: number;
    price?: string | number;
  }>;
}

export interface DecisionProduct {
  id: number;
  price?: number;
  created_at?: string;
  variants?: Array<{
    id?: number;
    title?: string;
    price?: string | number;
    inventory_quantity: number;
    inventory_management?: string | null;
    inventory_policy?: string | null;
  }>;
  unit_cost_coverage?: "complete" | "partial" | "missing";
}

function wilsonInterval(successes: number, total: number): [number, number] {
  if (total === 0) return [0, 1];
  const z = 1.96;
  const p = successes / total;
  const denominator = 1 + (z * z) / total;
  const center = (p + (z * z) / (2 * total)) / denominator;
  const radius =
    (z / denominator) *
    Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total));
  return [Math.max(0, center - radius), Math.min(1, center + radius)];
}

function rate(numerator: number, denominator: number): number | null {
  return denominator > 0 ? Math.round((numerator / denominator) * 10_000) / 10_000 : null;
}

function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function medianOf(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

function parseOrderSubtotal(order: DecisionOrder): number | null {
  const raw = order.current_subtotal_price ?? order.subtotal_price ?? order.total_price;
  if (raw === undefined || raw === null || raw === "") return null;
  const num = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function inferProductPrice(product: DecisionProduct): number | null {
  if (typeof product.price === "number" && Number.isFinite(product.price) && product.price > 0) {
    return product.price;
  }
  const firstVariantPrice = product.variants?.[0]?.price;
  if (firstVariantPrice !== undefined && firstVariantPrice !== null) {
    const parsed = Number(firstVariantPrice);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

/**
 * Builds each product's historical customer-acquisition role, downstream retention,
 * recency-weighted momentum, Day-1 basket economics, demand-weighted variant stock
 * coverage, and composite 0–100 Cold-Acquisition Election Score.
 *
 * Historical role comes strictly from identified buyers' first and later paid orders.
 * Stock, variant demand curves, cost coverage, and return risk govern test readiness.
 */
export function buildProductDecisions(
  orders: DecisionOrder[],
  products: DecisionProduct[],
  options: {
    asOf: string;
    ingestionComplete: boolean;
    ordersTruncated?: boolean;
    buyerOutcomes?: BuyerOutcomes;
    returnEvidence?: Record<string, StoreProductReturnEvidence>;
    returnEvidenceStatus?: "available" | "missing_scope" | "unavailable" | "error";
  },
): Map<number, ProductDecisionEvidence> {
  const now = new Date(options.asOf).getTime();
  const byCustomer = new Map<number, DecisionOrder[]>();
  const seenOrders = new Set<number>();
  const variantSalesByProduct = new Map<number, Map<number, number>>();

  for (const order of orders) {
    const orderAt = Date.parse(order.created_at);
    if (seenOrders.has(order.id) || !Number.isFinite(orderAt) || orderAt > now) continue;
    seenOrders.add(order.id);

    // Track historical unit volume by variant across all valid paid orders (including guest checkouts)
    // so size-curve / hero-variant demand coverage reflects actual variant popularity.
    for (const item of order.line_items || []) {
      if (!item.product_id || item.product_id <= 0) continue;
      if (item.variant_id && item.variant_id > 0) {
        const qty = Math.max(1, Number(item.quantity) || 1);
        let prodVariants = variantSalesByProduct.get(item.product_id);
        if (!prodVariants) {
          prodVariants = new Map<number, number>();
          variantSalesByProduct.set(item.product_id, prodVariants);
        }
        prodVariants.set(item.variant_id, (prodVariants.get(item.variant_id) || 0) + qty);
      }
    }

    const customerId = order.customer?.id;
    if (!customerId) continue;
    const customerOrders = byCustomer.get(customerId) || [];
    customerOrders.push(order);
    byCustomer.set(customerId, customerOrders);
  }

  const firstCounts = new Map<number, number>();
  const laterCounts = new Map<number, number>();
  const recent60dFirstCounts = new Map<number, number>();
  const priorFirstCounts = new Map<number, number>();
  const decayedFirstScores = new Map<number, number>();
  const firstOrderValueSums = new Map<number, number>();
  const firstOrderValueCounts = new Map<number, number>();
  const multiItemFirstCounts = new Map<number, number>();
  const eligibleCounts = new Map<number, number>();
  const repeatCounts = new Map<number, number>();

  let firstTotal = 0;
  let laterTotal = 0;
  let recent60dFirstTotal = 0;
  let priorFirstTotal = 0;
  let totalEligibleFirstBuyers = 0;
  let totalRepeatedFirstBuyers = 0;
  const allFirstOrderValues: number[] = [];

  for (const customerOrders of byCustomer.values()) {
    customerOrders.sort(
      (a, b) =>
        new Date(a.created_at).getTime() - new Date(b.created_at).getTime() || a.id - b.id,
    );

    // On high-volume stores where order pagination was bounded to the newest cohort,
    // Shopify's customer.orders_count reveals whether the buyer placed earlier orders
    // before the fetched window. If so, their orders inside this window are repeat
    // ("later") orders — never mistake them for a first-time order.
    if (options.ordersTruncated) {
      const lifetimeOrdersCount = Math.max(
        0,
        ...customerOrders.map((o) => Number(o.customer?.orders_count) || 0),
      );
      if (lifetimeOrdersCount > customerOrders.length) {
        for (const later of customerOrders) {
          laterTotal++;
          for (const productId of new Set(
            (later.line_items || []).map((item) => item.product_id).filter((id) => id > 0),
          )) {
            laterCounts.set(productId, (laterCounts.get(productId) || 0) + 1);
          }
        }
        continue;
      }
    }

    const first = customerOrders[0];
    firstTotal++;
    const firstAt = new Date(first.created_at).getTime();
    const isRecent60d = Number.isFinite(now) && firstAt > now - SIXTY_DAYS_MS;
    if (isRecent60d) {
      recent60dFirstTotal++;
    } else {
      priorFirstTotal++;
    }

    // Exponential recency weight with 90-day half-life
    const ageDays = Number.isFinite(now) ? Math.max(0, (now - firstAt) / DAY_MS) : 0;
    const decayWeight = Math.pow(0.5, ageDays / HALF_LIFE_DAYS);

    const lineItems = (first.line_items || []).filter((item) => item.product_id > 0);
    const firstProducts = new Set(lineItems.map((item) => item.product_id));
    const totalUnitsInFirstOrder = lineItems.reduce(
      (sum, item) => sum + Math.max(1, Number(item.quantity) || 1),
      0,
    );
    const isMultiItemFirstOrder = firstProducts.size > 1 || totalUnitsInFirstOrder > 1;
    const firstOrderSubtotal = parseOrderSubtotal(first);
    if (firstOrderSubtotal !== null) {
      allFirstOrderValues.push(firstOrderSubtotal);
    }

    for (const productId of firstProducts) {
      firstCounts.set(productId, (firstCounts.get(productId) || 0) + 1);
      decayedFirstScores.set(productId, (decayedFirstScores.get(productId) || 0) + decayWeight);
      if (isRecent60d) {
        recent60dFirstCounts.set(productId, (recent60dFirstCounts.get(productId) || 0) + 1);
      } else {
        priorFirstCounts.set(productId, (priorFirstCounts.get(productId) || 0) + 1);
      }
      if (isMultiItemFirstOrder) {
        multiItemFirstCounts.set(productId, (multiItemFirstCounts.get(productId) || 0) + 1);
      }
      if (firstOrderSubtotal !== null) {
        firstOrderValueSums.set(
          productId,
          (firstOrderValueSums.get(productId) || 0) + firstOrderSubtotal,
        );
        firstOrderValueCounts.set(
          productId,
          (firstOrderValueCounts.get(productId) || 0) + 1,
        );
      }
    }

    for (const later of customerOrders.slice(1)) {
      laterTotal++;
      for (const productId of new Set(
        (later.line_items || []).map((item) => item.product_id).filter((id) => id > 0),
      )) {
        laterCounts.set(productId, (laterCounts.get(productId) || 0) + 1);
      }
    }

    // Recent first orders cannot yet supply a complete 60-day observation.
    if (!Number.isFinite(now) || firstAt > now - SIXTY_DAYS_MS) continue;
    const boughtAgain = customerOrders.slice(1).some((order) => {
      const orderAt = new Date(order.created_at).getTime();
      return orderAt > firstAt && orderAt <= firstAt + SIXTY_DAYS_MS;
    });
    totalEligibleFirstBuyers++;
    if (boughtAgain) totalRepeatedFirstBuyers++;
    for (const productId of firstProducts) {
      eligibleCounts.set(productId, (eligibleCounts.get(productId) || 0) + 1);
      if (boughtAgain) repeatCounts.set(productId, (repeatCounts.get(productId) || 0) + 1);
    }
  }

  const storeMedianFirstOrderValue = medianOf(allFirstOrderValues);
  const storeBaselineRepeatRate60d =
    totalEligibleFirstBuyers > 0
      ? totalRepeatedFirstBuyers / totalEligibleFirstBuyers
      : 0.2;
  const catalogPriorReach = Math.max(0.05, 1 / Math.max(1, products.length));

  const result = new Map<number, ProductDecisionEvidence>();
  for (const product of products) {
    const firstCount = firstCounts.get(product.id) || 0;
    const laterCount = laterCounts.get(product.id) || 0;
    const firstReach = rate(firstCount, firstTotal);
    const laterReach = rate(laterCount, laterTotal);
    let role: ProductDecisionEvidence["role"] = "Insufficient Data";
    let roleConfidence: ProductDecisionEvidence["role_confidence"] = "insufficient";
    let roleReason = "Too few identified first and later orders to compare this product's role.";

    // Require at least 5% of identified first orders (or 3 orders in a smaller store)
    // so a 3-of-144 (2%) item is not falsely badged as a store Gateway Product.
    const minGatewayReach = 0.05;

    if (!options.ingestionComplete) {
      roleReason = "Order or catalog sync is incomplete; historical role is withheld.";
    } else if (laterTotal === 0) {
      roleReason = "First-order appearances are recorded, but no later orders are available for comparison.";
    } else if (
      firstTotal >= 3 &&
      firstCount >= 3 &&
      firstReach! >= minGatewayReach &&
      firstReach! > laterReach!
    ) {
      role = "Gateway";
      roleConfidence =
        firstTotal >= 10 &&
        laterTotal >= 10 &&
        wilsonInterval(firstCount, firstTotal)[0] > wilsonInterval(laterCount, laterTotal)[1]
          ? "strong"
          : "directional";
      roleReason = `${firstCount} of ${firstTotal} identified first orders contained this product, compared with ${laterCount} of ${laterTotal} later orders.`;
    } else if (
      laterTotal >= 3 &&
      laterCount >= 3 &&
      laterReach! >= minGatewayReach &&
      laterReach! > firstReach!
    ) {
      role = "Consideration";
      roleConfidence =
        firstTotal >= 10 &&
        laterTotal >= 10 &&
        wilsonInterval(laterCount, laterTotal)[0] > wilsonInterval(firstCount, firstTotal)[1]
          ? "strong"
          : "directional";
      roleReason = `${laterCount} of ${laterTotal} identified later orders contained this product, compared with ${firstCount} of ${firstTotal} first orders.`;
    } else if (
      (firstCount >= 3 && (firstReach ?? 0) >= minGatewayReach) ||
      (laterCount >= 3 && (laterReach ?? 0) >= minGatewayReach)
    ) {
      role = "Hybrid";
      roleConfidence = "directional";
      roleReason = `This product appeared in ${firstCount} first orders and ${laterCount} later orders; balanced demand across new and returning customers.`;
    } else if (firstCount > 0 || laterCount > 0) {
      roleReason = `Appeared in ${firstCount} of ${firstTotal} first orders (${Math.round((firstReach ?? 0) * 100)}%) — too small a share of store orders to confirm a gateway role yet.`;
    }

    // ─── 1. Recency-Weighted Acquisition Momentum & Emerging Gateway Detection ───
    const recentFirstCount = options.ingestionComplete
      ? recent60dFirstCounts.get(product.id) || 0
      : 0;
    const priorFirstCount = options.ingestionComplete
      ? priorFirstCounts.get(product.id) || 0
      : 0;
    const recentFirstReach = options.ingestionComplete
      ? rate(recentFirstCount, recent60dFirstTotal)
      : null;
    const priorFirstReach = rate(priorFirstCount, priorFirstTotal);
    const decayedScore = options.ingestionComplete
      ? round2(decayedFirstScores.get(product.id) || 0)
      : 0;

    let velocityTrend: StoreAcquisitionMomentum["velocity_trend"] = "insufficient_data";
    if (options.ingestionComplete && firstCount > 0) {
      if (priorFirstCount === 0 && recentFirstCount >= 2) {
        velocityTrend = "new_signal";
      } else if (
        recentFirstCount >= 2 &&
        recentFirstReach !== null &&
        priorFirstReach !== null &&
        recentFirstReach >= priorFirstReach * 1.25
      ) {
        velocityTrend = "accelerating";
      } else if (
        priorFirstCount >= 3 &&
        ((recent60dFirstTotal >= 3 &&
          (recentFirstCount === 0 ||
            (recentFirstReach !== null &&
              priorFirstReach !== null &&
              recentFirstReach < priorFirstReach * 0.4))) ||
          (recentFirstCount === 0 && decayedScore < firstCount * 0.35))
      ) {
        velocityTrend = "cooling";
      } else {
        velocityTrend = "steady";
      }
    }

    const isEmergingGateway =
      options.ingestionComplete &&
      recentFirstCount >= 2 &&
      recentFirstReach !== null &&
      recentFirstReach > (laterReach ?? 0) &&
      (velocityTrend === "new_signal" ||
        velocityTrend === "accelerating" ||
        (role === "Insufficient Data" && recentFirstReach >= catalogPriorReach * 1.5));

    const acquisitionMomentum: StoreAcquisitionMomentum = {
      recent_60d_first_orders: recentFirstCount,
      recent_60d_total_first_orders: options.ingestionComplete ? recent60dFirstTotal : 0,
      recent_first_order_reach: recentFirstReach,
      decayed_first_order_score: decayedScore,
      velocity_trend: velocityTrend,
      is_emerging_gateway: isEmergingGateway,
    };

    // ─── 2. Day-1 Basket Economics & Entry Price Accessibility ───
    const productPrice = inferProductPrice(product);
    const valSum = firstOrderValueSums.get(product.id) || 0;
    const valCount = firstOrderValueCounts.get(product.id) || 0;
    const avgFirstOrderValue =
      options.ingestionComplete && valCount > 0 ? round2(valSum / valCount) : null;
    const basketMultiplier =
      avgFirstOrderValue !== null && productPrice !== null && productPrice > 0
        ? round2(avgFirstOrderValue / productPrice)
        : null;
    const multiItemRate = options.ingestionComplete
      ? rate(multiItemFirstCounts.get(product.id) || 0, firstCount)
      : null;
    const priceVsMedianFirstOrder =
      productPrice !== null &&
      storeMedianFirstOrderValue !== null &&
      storeMedianFirstOrderValue > 0
        ? round2(productPrice / storeMedianFirstOrderValue)
        : null;

    const firstOrderEconomics: StoreFirstOrderEconomics = {
      avg_first_order_value: avgFirstOrderValue,
      basket_multiplier: basketMultiplier,
      multi_item_first_order_rate: multiItemRate,
      price_vs_median_first_order: priceVsMedianFirstOrder,
    };

    // ─── 3. Demand-Weighted Variant Readiness (Size-Curve Protection) ───
    const variants = product.variants || [];
    const inStock = variants.filter(variantSellable).length;
    const unweightedStockShare = variants.length > 0 ? round2(inStock / variants.length) : 0;

    const prodVariantSales = variantSalesByProduct.get(product.id);
    let demandWeightedStockShare: number | null = null;
    const stockedOutCoreVariants: string[] = [];
    if (variants.length > 1 && prodVariantSales && prodVariantSales.size > 0) {
      let totalTrackedUnits = 0;
      let inStockTrackedUnits = 0;
      for (const variant of variants) {
        if (variant.id == null) continue;
        const soldUnits = prodVariantSales.get(variant.id) || 0;
        totalTrackedUnits += soldUnits;
        if (variantSellable(variant)) {
          inStockTrackedUnits += soldUnits;
        }
      }
      if (totalTrackedUnits >= 3) {
        demandWeightedStockShare = rate(inStockTrackedUnits, totalTrackedUnits);
        for (const variant of variants) {
          if (variant.id == null || variantSellable(variant)) continue;
          const soldUnits = prodVariantSales.get(variant.id) || 0;
          if (soldUnits / totalTrackedUnits >= 0.25) {
            stockedOutCoreVariants.push(variant.title || `Variant #${variant.id}`);
          }
        }
      }
    }

    const coreVariantStockout =
      inStock > 0 &&
      demandWeightedStockShare !== null &&
      (demandWeightedStockShare < 0.5 ||
        (stockedOutCoreVariants.length > 0 && demandWeightedStockShare < 0.65));

    const variantStockCoverage: StoreVariantStockCoverage = {
      in_stock_variants: inStock,
      total_variants: variants.length,
      unweighted_stock_share: unweightedStockShare,
      demand_weighted_stock_share: demandWeightedStockShare,
      core_variant_stockout: coreVariantStockout,
      stocked_out_core_variants: stockedOutCoreVariants,
    };

    // ─── 4. Pre-Spend Readiness & Return Guardrails ───
    const returnEvidence = options.returnEvidence?.[String(product.id)];
    const returnEvidenceState =
      options.returnEvidenceStatus === "available"
        ? returnEvidence?.risk === "insufficient_data" || !returnEvidence
          ? "insufficient_data"
          : "available"
        : options.returnEvidenceStatus || "unavailable";
    const highValueEntry = options.buyerOutcomes?.high_value_entry.get(product.id);
    const postEntryBridge = options.buyerOutcomes?.post_entry_bridge?.get(product.id);

    const testReadiness: ProductDecisionEvidence["test_readiness"] =
      inStock === 0
        ? "hold"
        : !options.ingestionComplete ||
            inStock < variants.length ||
            coreVariantStockout ||
            product.unit_cost_coverage !== "complete" ||
            returnEvidence?.risk === "review"
          ? "review"
          : "planning_candidate";

    const readinessReasons =
      inStock === 0
        ? ["No catalog variant currently shows positive stock."]
        : [
            ...(!options.ingestionComplete
              ? ["Shopify order or catalog sync is incomplete; refresh before deciding."]
              : []),
            ...(coreVariantStockout
              ? [
                  `Core variant stockout: high-demand variant${stockedOutCoreVariants.length > 1 ? "s" : ""}${stockedOutCoreVariants.length ? ` (${stockedOutCoreVariants.join(", ")})` : ""} sold out — only ${Math.round((demandWeightedStockShare ?? 0) * 100)}% of historical buyer demand is currently in stock.`,
                ]
              : []),
            inStock < variants.length
              ? `${inStock} of ${variants.length} variants in stock${demandWeightedStockShare !== null && !coreVariantStockout ? ` (${Math.round(demandWeightedStockShare * 100)}% of historical demand covered)` : ""}.`
              : "All catalog variants in stock and ready to promote.",
            product.unit_cost_coverage !== "complete"
              ? "Variant costs are unrecorded in Shopify — verify your profit margins before setting ad budget."
              : "Unit costs recorded — verify target margin covers fulfillment before setting ad budget.",
            ...(returnEvidence?.risk === "review"
              ? [
                  `${returnEvidence.processed_return_units} of ${returnEvidence.eligible_units} eligible units had processed returns; review product quality before testing.`,
                ]
              : []),
          ];

    const eligible = options.ingestionComplete ? eligibleCounts.get(product.id) || 0 : 0;
    const repeated = options.ingestionComplete ? repeatCounts.get(product.id) || 0 : 0;
    const repeatRate60d = rate(repeated, eligible);

    // ─── 5. Proprietary 0–100 Cold-Acquisition Election Score ───
    const electionScore = computeProductElectionScore({
      ingestionComplete: options.ingestionComplete,
      role,
      roleConfidence,
      firstCount,
      firstTotal,
      laterCount,
      laterTotal,
      catalogPriorReach,
      decayedScore,
      eligible60d: eligible,
      repeated60d: repeated,
      storeBaselineRepeatRate60d,
      highValueEntry,
      postEntryBridge,
      acquisitionMomentum,
      firstOrderEconomics,
      variantStockCoverage,
      unitCostCoverage: product.unit_cost_coverage,
      returnRisk: returnEvidence?.risk,
    });

    result.set(product.id, {
      logic_version: GATEWAY_RULE_VERSION,
      source: "shopify_accessible_paid_orders_and_catalog",
      as_of: options.asOf,
      role,
      role_confidence: roleConfidence,
      first_order_count: firstCount,
      identified_first_orders: firstTotal,
      first_order_reach: firstReach,
      later_order_count: laterCount,
      identified_later_orders: laterTotal,
      later_order_reach: laterReach,
      role_reason: roleReason,
      follow_up_60d: {
        eligible_first_order_buyers: eligible,
        buyers_with_another_order: repeated,
        repeat_rate: repeatRate60d,
      },
      ...(highValueEntry ? { high_value_entry: highValueEntry } : {}),
      ...(postEntryBridge ? { post_entry_bridge: postEntryBridge } : {}),
      ...(returnEvidence ? { return_evidence: returnEvidence } : {}),
      return_evidence_state: returnEvidenceState,
      acquisition_momentum: acquisitionMomentum,
      first_order_economics: firstOrderEconomics,
      variant_stock_coverage: variantStockCoverage,
      election_score: electionScore,
      test_readiness: testReadiness,
      readiness_reasons: readinessReasons,
      limitations: [
        "First-purchase metrics reflect accessible store orders and identified buyer accounts.",
        ...(returnEvidenceState === "missing_scope"
          ? ["Shopify return access is not granted for this store."]
          : []),
        ...(returnEvidenceState === "error"
          ? ["Product return data could not be synced; no return risk assessment is shown."]
          : []),
        ...(returnEvidenceState === "unavailable"
          ? ["Product return evidence is unavailable for this snapshot."]
          : []),
        ...(returnEvidence?.risk === "insufficient_data"
          ? ["Too few eligible units to assess product return risk."]
          : []),
      ],
    });
  }
  return result;
}

function computeProductElectionScore(params: {
  ingestionComplete: boolean;
  role: ProductDecisionEvidence["role"];
  roleConfidence: ProductDecisionEvidence["role_confidence"];
  firstCount: number;
  firstTotal: number;
  laterCount: number;
  laterTotal: number;
  catalogPriorReach: number;
  decayedScore: number;
  eligible60d: number;
  repeated60d: number;
  storeBaselineRepeatRate60d: number;
  highValueEntry?: BuyerOutcomes["high_value_entry"] extends Map<number, infer V> ? V : never;
  postEntryBridge?: BuyerOutcomes["post_entry_bridge"] extends Map<number, infer V> ? V : never;
  acquisitionMomentum: StoreAcquisitionMomentum;
  firstOrderEconomics: StoreFirstOrderEconomics;
  variantStockCoverage: StoreVariantStockCoverage;
  unitCostCoverage?: "complete" | "partial" | "missing";
  returnRisk?: StoreProductReturnEvidence["risk"];
}): StoreProductElectionScore {
  if (!params.ingestionComplete) {
    return {
      total: 0,
      breakdown: {
        entry_lift: 0,
        retention_ltv: 0,
        momentum: 0,
        basket_economics: 0,
        operational_readiness: 0,
      },
    };
  }

  // 1. Entry Demand & Gateway Lift (0–35 pts)
  let entryLift = 0;
  if (params.firstCount > 0 && params.firstTotal > 0) {
    const wilsonLower = wilsonInterval(params.firstCount, params.firstTotal)[0];
    const wilsonPts = clamp(wilsonLower / 0.25, 0, 1) * 14;

    const alpha = 4;
    const p0 = params.catalogPriorReach;
    const shrunkFirst = (params.firstCount + alpha * p0) / (params.firstTotal + alpha);
    const shrunkLater =
      params.laterTotal > 0
        ? (params.laterCount + alpha * p0) / (params.laterTotal + alpha)
        : p0;
    const liftRatio =
      shrunkFirst + shrunkLater > 0
        ? (shrunkFirst - shrunkLater) / (shrunkFirst + shrunkLater)
        : 0;
    const liftPts = clamp((liftRatio + 0.4) / 0.9, 0, 1) * 13;

    const volumePts =
      clamp(Math.log1p(Math.max(params.decayedScore, params.firstCount * 0.4)) / Math.log1p(15), 0, 1) *
      6;
    const confidenceBonus =
      params.role === "Gateway" && params.roleConfidence === "strong"
        ? 2
        : params.role === "Gateway"
          ? 1
          : 0;

    entryLift = Math.round(clamp(wilsonPts + liftPts + volumePts + confidenceBonus, 0, 35));
  }

  // 2. Downstream Retention & LTV Expansion (0–25 pts)
  let retentionLtv = 0;
  if (params.eligible60d > 0) {
    const beta = 3;
    const shrunkRepeat60d =
      (params.repeated60d + beta * params.storeBaselineRepeatRate60d) /
      (params.eligible60d + beta);
    const sampleConfidence = 0.5 + 0.5 * clamp(params.eligible60d / 5, 0, 1);
    const repeatPts = clamp(shrunkRepeat60d / 0.5, 0, 1) * 17 * sampleConfidence;
    retentionLtv += repeatPts;
  } else if (params.firstCount > 0) {
    // Neutral prior when first orders are all younger than 60 days
    retentionLtv += 5;
  }

  if (params.highValueEntry && params.highValueEntry.baseline_share > 0) {
    const vipLift =
      params.highValueEntry.high_value_share / params.highValueEntry.baseline_share;
    const vipPts = clamp((vipLift - 0.8) / 1.4, 0, 1) * 8;
    retentionLtv += vipPts;
  } else if (params.postEntryBridge) {
    // When top-decile 50-buyer cohort is not yet reached, reward proven 60d value expansion
    // and cross-catalog exploration from the post-entry transition bridge.
    const expansionMultiple = params.postEntryBridge.value_expansion_60d_multiple ?? 1;
    const expansionPts = clamp((expansionMultiple - 1) / 0.8, 0, 1) * 5;
    const crossCatalogShare =
      params.postEntryBridge.repeat_buyers_from_entry > 0
        ? params.postEntryBridge.cross_catalog_repeat_buyers /
          params.postEntryBridge.repeat_buyers_from_entry
        : 0;
    const crossPts = clamp(crossCatalogShare, 0, 1) * 3;
    retentionLtv += expansionPts + crossPts;
  }
  retentionLtv = Math.round(clamp(retentionLtv, 0, 25));

  // 3. Recent Acquisition Momentum (0–15 pts)
  let momentum = 0;
  const {
    recent_60d_first_orders,
    recent_60d_total_first_orders,
    recent_first_order_reach,
    velocity_trend,
  } = params.acquisitionMomentum;

  if (recent_60d_first_orders > 0) {
    const reachFactor = clamp((recent_first_order_reach ?? 0) / 0.25, 0, 1) * 6;
    const countFactor = clamp(Math.log1p(recent_60d_first_orders) / Math.log1p(10), 0, 1) * 4;
    const trendBonus =
      velocity_trend === "accelerating"
        ? 5
        : velocity_trend === "new_signal"
          ? 4
          : velocity_trend === "steady"
            ? 3
            : 1;
    momentum = Math.round(clamp(reachFactor + countFactor + trendBonus, 0, 15));
  } else if (params.firstCount > 0) {
    if (velocity_trend === "cooling") {
      // Legacy product whose acquisition velocity has stalled
      momentum = 2;
    } else {
      // Historical snapshot without recent 60d store orders
      momentum = Math.round(
        clamp((Math.log1p(params.decayedScore) / Math.log1p(10)) * 9, 3, 10),
      );
    }
  }

  // 4. Day-1 Basket & Price Accessibility (0–15 pts)
  let basketEconomics = 0;
  if (params.firstCount > 0) {
    const {
      basket_multiplier,
      multi_item_first_order_rate,
      price_vs_median_first_order,
    } = params.firstOrderEconomics;

    const multiplierPts =
      basket_multiplier !== null
        ? clamp((basket_multiplier - 0.85) / 0.65, 0, 1) * 7
        : 3.5;
    const attachPts =
      multi_item_first_order_rate !== null
        ? clamp(multi_item_first_order_rate / 0.5, 0, 1) * 4
        : 1.5;
    let pricePts = 2.5;
    if (price_vs_median_first_order !== null) {
      if (price_vs_median_first_order >= 0.35 && price_vs_median_first_order <= 1.15) {
        pricePts = 4;
      } else if (price_vs_median_first_order <= 1.5) {
        pricePts = 2.5;
      } else {
        pricePts = 1;
      }
    }
    basketEconomics = Math.round(clamp(multiplierPts + attachPts + pricePts, 0, 15));
  }

  // 5. Operational & Margin Readiness (0–10 pts)
  let operationalReadiness = 0;
  if (params.variantStockCoverage.in_stock_variants > 0) {
    const effectiveStockShare =
      params.variantStockCoverage.demand_weighted_stock_share ??
      params.variantStockCoverage.unweighted_stock_share;
    const stockPts = params.variantStockCoverage.core_variant_stockout
      ? 0
      : Math.round(clamp(effectiveStockShare, 0, 1) * 5);
    const costPts =
      params.unitCostCoverage === "complete"
        ? 2
        : params.unitCostCoverage === "partial"
          ? 1
          : 0;
    const returnPts =
      params.returnRisk === "review"
        ? 0
        : params.returnRisk === "observed"
          ? 3
          : 2;
    operationalReadiness = clamp(stockPts + costPts + returnPts, 0, 10);
  }

  const total = clamp(
    entryLift + retentionLtv + momentum + basketEconomics + operationalReadiness,
    0,
    100,
  );

  return {
    total,
    breakdown: {
      entry_lift: entryLift,
      retention_ltv: retentionLtv,
      momentum,
      basket_economics: basketEconomics,
      operational_readiness: operationalReadiness,
    },
  };
}

/**
 * Compares products for cold-acquisition testing without altering their historical role.
 *
 * Hierarchy:
 * 1. Out-of-stock / held products always rank last (Tier 2).
 * 2. Products with severe operational risk (elevated return risk, broken core-variant size curve,
 *    or incomplete sync) rank below clean marketable candidates (Tier 1 vs Tier 0).
 *    Note: A missing Shopify unit_cost field or a minor fringe variant out of stock does NOT
 *    artificially demote a strong Gateway below a weak candidate; instead it is reflected in
 *    the 10-point operational_readiness component of `election_score`.
 * 3. Gateway products (and Emerging Gateways) rank ahead of non-Gateway products.
 * 4. Candidates are ranked by their multi-factor `election_score.total` (combining Bayesian
 *    first-order lift, 60d repeat retention + 180d VIP lift, 60d recency momentum, Day-1 basket
 *    multiplier, and demand-weighted variant readiness), breaking ties by readiness, confidence,
 *    60-day repeat rate, first-order count, and revenue.
 */
export function compareProductsForTest(
  a: {
    in_stock?: boolean | null;
    gateway_classification?: string;
    product_decision?: ProductDecisionEvidence;
    revenue?: number | null;
  },
  b: {
    in_stock?: boolean | null;
    gateway_classification?: string;
    product_decision?: ProductDecisionEvidence;
    revenue?: number | null;
  },
): number {
  const operationalTier = (product: typeof a) => {
    const decision = product.product_decision;
    if (product.in_stock === false || decision?.test_readiness === "hold") return 2;
    if (!decision) return 0;
    const hasReturnRisk = decision.return_evidence?.risk === "review";
    const hasCoreStockout = decision.variant_stock_coverage?.core_variant_stockout === true;
    const hasSevereUnweightedGap =
      decision.variant_stock_coverage !== undefined &&
      decision.variant_stock_coverage.demand_weighted_stock_share === null &&
      decision.variant_stock_coverage.total_variants > 1 &&
      decision.variant_stock_coverage.unweighted_stock_share < 0.5;
    if (hasReturnRisk || hasCoreStockout || hasSevereUnweightedGap) return 1;
    // If no gateway signal exists and readiness is review, keep below clean planning_candidates
    const role = decision.role || product.gateway_classification;
    if (role !== "Gateway" && decision.test_readiness === "review") return 1;
    return 0;
  };

  const tierDiff = operationalTier(a) - operationalTier(b);
  if (tierDiff !== 0) return tierDiff;

  const roleRank = (product: typeof a) => {
    const role = product.product_decision?.role || product.gateway_classification;
    if (role === "Gateway") return 0;
    if (product.product_decision?.acquisition_momentum?.is_emerging_gateway) return 1;
    if (role === "Hybrid") return 2;
    return 3;
  };

  const roleDiff = roleRank(a) - roleRank(b);
  if (roleDiff !== 0) return roleDiff;

  // Multi-factor Cold-Acquisition Election Score comparison
  const scoreA = a.product_decision?.election_score?.total;
  const scoreB = b.product_decision?.election_score?.total;
  if (scoreA !== undefined && scoreB !== undefined && scoreA !== scoreB) {
    return scoreB - scoreA;
  }

  // Deterministic tie-breakers
  const readinessRank = (product: typeof a) =>
    !product.in_stock || product.product_decision?.test_readiness === "hold"
      ? 2
      : product.product_decision?.test_readiness === "review"
        ? 1
        : 0;
  const readinessDifference = readinessRank(a) - readinessRank(b);
  if (readinessDifference !== 0) return readinessDifference;

  const confidenceRank = (product: typeof a) =>
    product.product_decision?.role_confidence === "strong" ? 0 : 1;
  const confidenceDifference = confidenceRank(a) - confidenceRank(b);
  if (confidenceDifference !== 0) return confidenceDifference;

  const followUpDifference =
    (b.product_decision?.follow_up_60d.repeat_rate ?? -1) -
    (a.product_decision?.follow_up_60d.repeat_rate ?? -1);
  if (followUpDifference !== 0) return followUpDifference;

  const firstOrderDifference =
    (b.product_decision?.first_order_count ?? 0) -
    (a.product_decision?.first_order_count ?? 0);
  if (firstOrderDifference !== 0) return firstOrderDifference;

  return (b.revenue ?? 0) - (a.revenue ?? 0);
}

/**
 * The version of the Gateway candidate list's order (OT-ONEOFF-01, PR A): the pairwise procedure of
 * `orderByPairwisePreference` over `compareProductsForTest`, with the identity rule of `listGatewayTestCandidates`. It is
 * not `GATEWAY_RULE_VERSION`: the list changes neither roles, scores, readiness nor confidence. Any change to the order,
 * its tie-break, fallback or identity rule included, must raise it, because a position is only meaningful under its
 * order. (An earlier draft of PR A sorted natively after an ID normalisation; it was never merged or stored, so it has
 * no version.)
 */
export const GATEWAY_CANDIDATE_ORDER_VERSION = 1 as const;

/** Why a Gateway or emerging-Gateway product is held out of the candidate list. Both can apply. */
export type GatewayCandidateHoldReason = "out_of_stock" | "readiness_hold";

/**
 * A candidate's test readiness, as its product decision records it. `review`: the decision lists readiness reasons that
 * need review before a test. `null`: the snapshot has no decision for the product, so its readiness is unknown. Only
 * `planning_candidate` may be presented as a candidate for test planning; none of the three is an advertising-policy,
 * launch or commercial approval.
 */
export type GatewayReadiness = "planning_candidate" | "review" | null;

/** Why a product's identity cannot order it: no exact positive integer ID, or an ID another given product shares. */
export type GatewayIdentityProblem = "invalid_id" | "duplicate_id";

/** What the candidate list reads from a product. */
export interface GatewayCandidateInput {
  id?: string | number | null;
  gateway_classification?: string;
  product_decision?: ProductDecisionEvidence;
  in_stock?: boolean | null;
  revenue?: number | null;
}

export interface GatewayTestCandidate<T> {
  product: T;
  /** 1-based position in this list. It ranks the products of the evaluated snapshot only, never a whole catalogue. */
  rank: number;
  /** The product decision's own test readiness, unchanged (see `GatewayReadiness`). */
  readiness: GatewayReadiness;
  /**
   * How its position was decided. `comparator`: against every other candidate by `compareProductsForTest`, an exact tie
   * going to the lower product ID. `product_id`: the comparator could not order it against the rest of its group (a
   * directed cycle or a contradiction), so that group is listed by product ID (see `orderByPairwisePreference`).
   */
  order_basis: "comparator" | "product_id";
}

export interface GatewayHeldProduct<T> {
  product: T;
  reasons: GatewayCandidateHoldReason[];
}

/** A Gateway or emerging-Gateway product of a list that could not be ranked (status `identity_invalid`). */
export interface GatewayUnrankedProduct<T> {
  product: T;
  /** Its hold reasons, as `held` would give them; empty for a product that would otherwise be a candidate. */
  reasons: GatewayCandidateHoldReason[];
  /** Its own identity problem; null when its ID is valid and unique and another product's is not. */
  identity_problem: GatewayIdentityProblem | null;
}

/** How the candidates' order was reached. All zero and empty when nothing was ranked. */
export interface GatewayOrderReport {
  /** Pairs the comparator scored equal both ways, each decided by the lower product ID. */
  exact_ties: number;
  /** Pairs whose two comparisons disagree: the same sign both ways, 0 one way only, or not a number. */
  contradictions: number;
  /** The groups the comparator could not order, in list order, each as its products' IDs in list (ID) order. */
  product_id_groups: string[][];
}

export interface GatewayTestCandidateList<T> {
  order_version: typeof GATEWAY_CANDIDATE_ORDER_VERSION;
  /**
   * `ranked`: every Gateway and emerging-Gateway product given has an exact positive integer ID that no other product
   * given shares, and `candidates` and `held` are ordered. `identity_invalid`: at least one has not; nothing is ranked,
   * `candidates` and `held` are empty, and every such product is in `unranked` with its problem. Membership is never
   * changed to hide a malformed identity: an unranked product is reported, not dropped.
   */
  status: "ranked" | "identity_invalid";
  /** Gateway and emerging-Gateway products that are not on hold, in test order. */
  candidates: GatewayTestCandidate<T>[];
  /** Gateway and emerging-Gateway products held out of the list, ordered by the same procedure, with the reasons. */
  held: GatewayHeldProduct<T>[];
  /** Only for `identity_invalid`: every Gateway and emerging-Gateway product, in identity order (see `listGatewayTestCandidates`). */
  unranked: GatewayUnrankedProduct<T>[];
  order: GatewayOrderReport;
}

const DECIMAL_ID = /^[1-9][0-9]*$/;

/**
 * A product ID as an exact decimal string, or null when it is not a positive integer ID. A string is never converted to
 * a number, so an ID above Number.MAX_SAFE_INTEGER keeps every digit; a number is accepted only when it is a safe
 * integer, because a larger one has already lost digits and no longer names one product.
 */
export function canonicalProductId(id: unknown): string | null {
  if (typeof id === "string") return DECIMAL_ID.test(id) ? id : null;
  if (typeof id === "number" && Number.isSafeInteger(id) && id > 0) return String(id);
  return null;
}

/** Two canonical decimal IDs by numeric value: without leading zeros, a shorter one is smaller, else digit by digit. */
const compareDecimalIds = (a: string, b: string): number =>
  a.length !== b.length ? a.length - b.length : a < b ? -1 : a > b ? 1 : 0;

/**
 * Orders two products by ID exactly: valid IDs by numeric value (decimal strings without leading zeros compare by length,
 * then digit by digit), then IDs that are not valid, after them, by their text. 0 only for the same ID.
 */
export function compareProductIds(a: unknown, b: unknown): number {
  const left = canonicalProductId(a);
  const right = canonicalProductId(b);
  if (left !== null && right !== null) return compareDecimalIds(left, right);
  if (left !== null) return -1;
  if (right !== null) return 1;
  const leftText = a === undefined || a === null ? "" : String(a);
  const rightText = b === undefined || b === null ? "" : String(b);
  return leftText < rightText ? -1 : leftText > rightText ? 1 : 0;
}

/** One ordering, as `orderByPairwisePreference` produces it. */
export interface PairwiseOrder<T> {
  /** The items, first preferred first. */
  items: T[];
  /** For each item of `items`: true when its place came from the product-ID fallback (a group of two or more). */
  by_product_id: boolean[];
  /** The fallback groups, in order, each in product-ID order. */
  product_id_groups: T[][];
  exact_ties: number;
  contradictions: number;
}

/**
 * Strongly connected components of a directed graph given as an n×n matrix (`edge[i * n + j]` is 1 for an edge i → j),
 * by Tarjan's algorithm without recursion. Components come out in reverse topological order: a component is emitted only
 * after every component it reaches. O(n²) time for a matrix.
 */
function strongComponents(n: number, edge: Uint8Array): number[][] {
  const index = new Int32Array(n).fill(-1);
  const low = new Int32Array(n);
  const onStack = new Uint8Array(n);
  const stack: number[] = [];
  const components: number[][] = [];
  let next = 0;
  for (let root = 0; root < n; root++) {
    if (index[root] !== -1) continue;
    const frames: Array<[node: number, nextNeighbour: number]> = [[root, 0]];
    index[root] = low[root] = next++;
    stack.push(root);
    onStack[root] = 1;
    while (frames.length > 0) {
      const frame = frames[frames.length - 1];
      const v = frame[0];
      if (frame[1] < n) {
        const w = frame[1]++;
        if (!edge[v * n + w]) continue;
        if (index[w] === -1) {
          index[w] = low[w] = next++;
          stack.push(w);
          onStack[w] = 1;
          frames.push([w, 0]);
        } else if (onStack[w]) {
          low[v] = Math.min(low[v], index[w]);
        }
        continue;
      }
      frames.pop();
      if (low[v] === index[v]) {
        const component: number[] = [];
        let w: number;
        do {
          w = stack.pop()!;
          onStack[w] = 0;
          component.push(w);
        } while (w !== v);
        components.push(component);
      }
      if (frames.length > 0) {
        const parent = frames[frames.length - 1][0];
        low[parent] = Math.min(low[parent], low[v]);
      }
    }
  }
  return components;
}

/**
 * Orders items by a pairwise preference that need not be consistent (order version 1; OT-ONEOFF-01, PR A).
 *
 * Precondition: `idOf` gives every item a canonical decimal ID (`canonicalProductId`) that no other item has.
 *
 * 1. The items are put in product-ID order (a native sort, but only by ID: a strict total order). Every unordered pair
 *    {a, b} is compared both ways, `compare(a, b)` and `compare(b, a)`:
 *    - one way negative and the other positive: the comparator prefers one, which gets an edge to the other;
 *    - 0 both ways: an exact tie, decided by the lower product ID (an edge from it);
 *    - anything else (the same sign both ways, 0 one way only, or NaN): a contradiction, recorded as edges both ways.
 * 2. Every pair now has at least one edge. The strongly connected components are found (Tarjan). Between two components
 *    every edge runs the same way (edges both ways would make them one component), and there is an edge between every
 *    two, so the components form a tournament without cycles: a transitive one, with exactly one order.
 * 3. The components are listed in that order. A component of one item is placed by the comparator. A component of two or
 *    more items (a directed cycle, or a contradiction) is the fallback: its items are listed by product ID.
 *
 * Why the result depends only on the set, never on the input order: each edge is a function of one pair's two items
 * (the comparator reads nothing else) and their IDs; the components and their order are properties of that graph; and
 * the IDs are distinct. So a permutation, reversal or rotation of the input gives the same graph and the same output.
 *
 * Guarantees: with no cycle every component is one item, and the order keeps every pairwise preference of the comparator,
 * exact ties by ID included. With a cycle, every preference between items of different components is kept, and only the
 * items inside a cycle's component are ordered by ID. When the comparator is a strict weak order on the set, the result
 * equals sorting by the comparator with the product ID as the last key. `compare` is never handed to a native sort.
 *
 * Cost: n(n − 1) comparator calls and O(n²) time for the components; O(n²) bytes for the relation. A candidate list is
 * bounded by its snapshot's products (at most MAX_SNAPSHOT_PRODUCTS, 1,000: about a million calls and 1 MB at most).
 */
export function orderByPairwisePreference<T>(
  input: readonly T[],
  compare: (a: T, b: T) => number,
  idOf: (item: T) => string,
): PairwiseOrder<T> {
  const items = [...input].sort((a, b) => compareDecimalIds(idOf(a), idOf(b)));
  const n = items.length;
  const edge = new Uint8Array(n * n);
  let exactTies = 0;
  let contradictions = 0;
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const forward = compare(items[i], items[j]);
      const backward = compare(items[j], items[i]);
      if (forward < 0 && backward > 0) edge[i * n + j] = 1;
      else if (forward > 0 && backward < 0) edge[j * n + i] = 1;
      else if (forward === 0 && backward === 0) {
        // i < j in ID order, so i has the lower ID.
        edge[i * n + j] = 1;
        exactTies++;
      } else {
        edge[i * n + j] = 1;
        edge[j * n + i] = 1;
        contradictions++;
      }
    }
  }
  const ordered: T[] = [];
  const byProductId: boolean[] = [];
  const groups: T[][] = [];
  for (const component of strongComponents(n, edge).reverse()) {
    // Indices follow ID order, so ascending indices are ascending product IDs.
    const members = [...component].sort((x, y) => x - y).map((index) => items[index]);
    if (members.length > 1) groups.push(members);
    for (const member of members) {
      ordered.push(member);
      byProductId.push(members.length > 1);
    }
  }
  return { items: ordered, by_product_id: byProductId, product_id_groups: groups, exact_ties: exactTies, contradictions };
}

const isGatewayOrEmerging = (product: GatewayCandidateInput) => {
  const role = product.product_decision?.role || product.gateway_classification;
  return role === "Gateway" || product.product_decision?.acquisition_momentum?.is_emerging_gateway === true;
};

const holdReasons = (product: GatewayCandidateInput): GatewayCandidateHoldReason[] => [
  ...(product.in_stock === false ? (["out_of_stock"] as const) : []),
  ...(product.product_decision?.test_readiness === "hold" ? (["readiness_hold"] as const) : []),
];

/**
 * A product's content as canonical JSON (keys sorted), to order products that have no usable identity. Products with
 * the same text are equal as data, so their relative order cannot change the result.
 */
function contentKey(value: unknown): string {
  try {
    return (
      JSON.stringify(value, (_key, item: unknown) =>
        item && typeof item === "object" && !Array.isArray(item)
          ? Object.fromEntries(Object.entries(item as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
          : item,
      ) ?? ""
    );
  } catch {
    return "";
  }
}

const NOTHING_ORDERED: GatewayOrderReport = { exact_ties: 0, contradictions: 0, product_id_groups: [] };

/**
 * The Gateway test candidates of one store snapshot, in a deterministic order (OT-ONEOFF-01, PR A). Membership is
 * `selectGatewayTestCandidate`'s, unchanged: a Gateway or emerging-Gateway product that is not out of stock and not on
 * readiness hold. Gateway and emerging-Gateway products that fail only the hold test are reported in `held` with their
 * reasons. Nothing here assesses, re-scores or reclassifies a product; the list is a rank within the products given,
 * which for a stored snapshot is the snapshot's own product list (see `describeGatewaySnapshotCoverage`).
 *
 * Order: `orderByPairwisePreference` over `compareProductsForTest`, for the candidates and, separately, for `held`.
 *
 * Identity: every Gateway and emerging-Gateway product needs an exact positive integer ID (`canonicalProductId`) that no
 * other product given shares, because the order's tie-break and fallback are by ID. If any has not, the list ranks
 * nothing (status `identity_invalid`): no candidate, so no top candidate, and every such product reported in `unranked`
 * with its own problem, ordered by ID (`compareProductIds`) and then by its content as canonical JSON. Products that
 * still tie are equal as data, so that order does not depend on the input order either.
 */
export function listGatewayTestCandidates<T extends GatewayCandidateInput>(
  products: readonly T[],
): GatewayTestCandidateList<T> {
  const members = products.filter(isGatewayOrEmerging);
  const idCounts = new Map<string, number>();
  for (const product of products) {
    const id = canonicalProductId(product.id);
    if (id !== null) idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
  }
  const identityProblem = (product: T): GatewayIdentityProblem | null => {
    const id = canonicalProductId(product.id);
    if (id === null) return "invalid_id";
    return (idCounts.get(id) ?? 0) > 1 ? "duplicate_id" : null;
  };

  if (members.some((product) => identityProblem(product) !== null)) {
    const keyed = members.map((product) => ({ product, content: contentKey(product) }));
    keyed.sort(
      (a, b) =>
        compareProductIds(a.product.id, b.product.id) || (a.content < b.content ? -1 : a.content > b.content ? 1 : 0),
    );
    return {
      order_version: GATEWAY_CANDIDATE_ORDER_VERSION,
      status: "identity_invalid",
      candidates: [],
      held: [],
      unranked: keyed.map(({ product }) => ({ product, reasons: holdReasons(product), identity_problem: identityProblem(product) })),
      order: NOTHING_ORDERED,
    };
  }

  const idOf = (product: T) => canonicalProductId(product.id)!;
  const candidates = orderByPairwisePreference(
    members.filter((product) => holdReasons(product).length === 0),
    compareProductsForTest,
    idOf,
  );
  const held = orderByPairwisePreference(
    members.filter((product) => holdReasons(product).length > 0),
    compareProductsForTest,
    idOf,
  );
  return {
    order_version: GATEWAY_CANDIDATE_ORDER_VERSION,
    status: "ranked",
    candidates: candidates.items.map((product, index) => {
      const readiness = product.product_decision?.test_readiness;
      return {
        product,
        rank: index + 1,
        readiness: readiness === "planning_candidate" || readiness === "review" ? readiness : null,
        order_basis: candidates.by_product_id[index] ? "product_id" : "comparator",
      };
    }),
    held: held.items.map((product) => ({ product, reasons: holdReasons(product) })),
    unranked: [],
    order: {
      exact_ties: candidates.exact_ties,
      contradictions: candidates.contradictions,
      product_id_groups: candidates.product_id_groups.map((group) => group.map(idOf)),
    },
  };
}

/**
 * Selects the top gateway test candidate: the first entry of `listGatewayTestCandidates`, or null when it has none,
 * including when it ranks nothing because of a missing or shared product ID. Prioritizes ready/marketable Gateways by
 * their composite Cold-Acquisition Election Score, with graceful fallback to emerging gateways when a store is still
 * accumulating lifetime history. Products on hold (out of stock) are never selected as active test candidates. The
 * winner depends only on the set of products given (see `orderByPairwisePreference`): on an exact tie the lower product
 * ID wins, and when the comparator cycles among the leaders, the lowest product ID among them.
 */
export function selectGatewayTestCandidate<T extends GatewayCandidateInput>(products: readonly T[]): T | null {
  return listGatewayTestCandidates(products).candidates[0]?.product ?? null;
}

/**
 * What a candidate list ranked: the products of one stored snapshot, set against the catalogue as the snapshot's
 * producer recorded it. Read from the snapshot only; nothing is fetched.
 */
export interface GatewaySnapshotCoverage {
  /** When the evaluated snapshot was built, as the snapshot records it. */
  generated_at: string | null;
  /** Products in the snapshot: the only products a candidate list over it can rank. */
  snapshot_products: number;
  /**
   * An authoritative active-catalogue count, or null. Null when the count was unavailable, when it counted a mirror
   * whose import was not complete, and for every snapshot older than schema 10. Never the snapshot's own product count.
   */
  catalogue_products: number | null;
  /**
   * complete: positively established that the snapshot holds every active catalogue product (the product read reached
   * the end, nothing was cut by the snapshot cap, and the sync finished). partial: positively established that it does
   * not. unknown: neither can be established, including an unavailable count with nothing else to go on.
   */
  status: "complete" | "partial" | "unknown";
  /** false when the snapshot records that the sync building it did not finish; null when it records nothing. */
  sync_complete: boolean | null;
  /** recorded: from the snapshot's product coverage (schema 10). legacy: an older snapshot, which records no provenance. */
  basis: "recorded" | "legacy";
}

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** The snapshot's product coverage if it is well formed; anything else is treated as not recorded. */
function recordedProductCoverage(value: unknown): StoreProductCoverage | null {
  if (!value || typeof value !== "object") return null;
  const coverage = value as Partial<StoreProductCoverage>;
  const count = coverage.catalogue_count as Partial<{ status: string; active_products: unknown; source: unknown }> | undefined;
  const countOk =
    count?.status === "unavailable" ||
    (count?.status === "known" &&
      isCount(count.active_products) &&
      (count.source === "shopify_count_api" || count.source === "mirror_active_count"));
  const readOk = coverage.product_read === "complete" || coverage.product_read === "truncated" || coverage.product_read === "failed";
  return countOk && readOk && isCount(coverage.products_evaluated) && isCount(coverage.snapshot_cap)
    ? (coverage as StoreProductCoverage)
    : null;
}

export function describeGatewaySnapshotCoverage(snapshot: {
  products?: readonly unknown[] | null;
  store?: { total_products?: number | null } | null;
  generated_at?: string | null;
  data_quality?: { ingestion_complete?: boolean | null; product_coverage?: unknown } | null;
}): GatewaySnapshotCoverage {
  const snapshotProducts = snapshot.products?.length ?? 0;
  const ingestion = snapshot.data_quality?.ingestion_complete;
  const syncComplete = typeof ingestion === "boolean" ? ingestion : null;
  const generatedAt = typeof snapshot.generated_at === "string" ? snapshot.generated_at : null;
  const recorded = recordedProductCoverage(snapshot.data_quality?.product_coverage);

  if (!recorded) {
    // An older snapshot: store.total_products is the larger of a count and the products read, so it can only show that
    // the snapshot holds fewer products than were known. It is never taken as a catalogue count, and never as complete.
    const total = snapshot.store?.total_products;
    return {
      generated_at: generatedAt,
      snapshot_products: snapshotProducts,
      catalogue_products: null,
      status: isCount(total) && total > snapshotProducts ? "partial" : "unknown",
      sync_complete: syncComplete,
      basis: "legacy",
    };
  }

  const count = recorded.catalogue_count;
  const catalogueProducts =
    count.status === "known" && (count.source === "shopify_count_api" || syncComplete === true) ? count.active_products : null;
  const cutByCap = recorded.products_evaluated > snapshotProducts;
  const partial =
    recorded.product_read === "truncated" || cutByCap || (catalogueProducts !== null && catalogueProducts > snapshotProducts);
  const complete = !partial && recorded.product_read === "complete" && syncComplete === true;
  return {
    generated_at: generatedAt,
    snapshot_products: snapshotProducts,
    catalogue_products: catalogueProducts,
    status: partial ? "partial" : complete ? "complete" : "unknown",
    sync_complete: syncComplete,
    basis: "recorded",
  };
}

/** What a displayed Gateway rank is relative to, in words. */
export interface GatewayRankScope {
  /** Candidates the rank was taken among; for a list that could not be ranked, the products that would have been. */
  candidates: number;
  /** The candidates as a kind: "in-stock Gateway candidates", or "Gateway candidates not marked out of stock". */
  population: string;
  population_singular: string;
  /** "in your latest store snapshot of 1,000 products (2,400 active products in your catalogue; the rest were not ranked)" */
  snapshot_phrase: string;
  /** After a product name: "ranked first among 4 in-stock Gateway candidates in your latest store snapshot of …" or "the only …". Null when nothing is ranked. */
  top_phrase: string | null;
  /** "ranks first among the 4 in-stock Gateway candidates" or "is the only in-stock Gateway candidate". Null when nothing is ranked. */
  position_phrase: string | null;
  /** When the top candidate's place came from the product-ID fallback; empty otherwise. */
  order_note: string;
  /** The top candidate's readiness when it is not a planning candidate (review first, or unknown); empty otherwise. */
  readiness_note: string;
  /** That a rank is not an advertising-policy check; empty when nothing is ranked. */
  policy_note: string;
  /** All of it, as one visible note. */
  sentence: string;
}

/**
 * The scope of a displayed Gateway rank (OT-ONEOFF-01, PR A), from the list the rank came from: how many candidates it
 * was taken among and of what kind, how many products the snapshot holds, and how much of the catalogue that is; then
 * the top candidate's readiness when it is not a planning candidate, and that a rank is not an advertising-policy
 * check. A candidate meets the list's role, stock and readiness-hold rules only: nothing here calls it eligible,
 * approved or ready to launch, and no wording implies a catalogue-wide rank.
 */
export function gatewayRankScope<T extends GatewayCandidateInput>(input: {
  coverage: GatewaySnapshotCoverage;
  list: GatewayTestCandidateList<T>;
  /** True when the caller gave the list only products marked in stock. */
  inputInStockOnly: boolean;
}): GatewayRankScope {
  const { coverage, list } = input;
  const count = (n: number) => n.toLocaleString("en-US");
  const plural = (n: number, word: string) => `${count(n)} ${word}${n === 1 ? "" : "s"}`;

  // The products the rank was (or, unranked, would have been) taken among: the kind is read from them, not assumed.
  const members =
    list.status === "ranked"
      ? list.candidates.map((entry) => entry.product)
      : list.unranked.filter((entry) => entry.reasons.length === 0).map((entry) => entry.product);
  const n = members.length;
  const inStock = input.inputInStockOnly || (n > 0 && members.every((product) => product.in_stock === true));
  const qualifier = inStock ? "in-stock " : "";
  const suffix = !inStock && n > 0 ? " not marked out of stock" : "";
  const population = `${qualifier}Gateway candidates${suffix}`;
  const populationSingular = `${qualifier}Gateway candidate${suffix}`;

  const extent =
    coverage.status === "complete"
      ? "covers your whole active catalogue"
      : coverage.status === "partial"
        ? coverage.catalogue_products !== null
          ? `${count(coverage.catalogue_products)} active products in your catalogue; the rest were not ranked`
          : "not your whole catalogue; the rest were not ranked"
        : "whether it covers your whole catalogue is unknown";
  const sync = coverage.sync_complete === false ? "; built from a sync that did not finish" : "";
  const snapshotPhrase = `in your latest store snapshot of ${plural(coverage.snapshot_products, "product")} (${extent}${sync})`;

  const ranked = list.status === "ranked" && n > 0;
  const top = ranked ? list.candidates[0] : null;
  const topPhrase = !ranked
    ? null
    : n === 1
      ? `the only ${populationSingular} ${snapshotPhrase}`
      : `ranked first among ${count(n)} ${population} ${snapshotPhrase}`;
  const positionPhrase = !ranked ? null : n === 1 ? `is the only ${populationSingular}` : `ranks first among the ${count(n)} ${population}`;
  // The top candidate's fallback group is the first one, because the list starts with it.
  const topGroup = top?.order_basis === "product_id" ? (list.order.product_id_groups[0]?.length ?? 0) : 0;
  const orderNote =
    topGroup > 1 ? `The ranking rules could not order the top ${count(topGroup)} against each other, so they are listed by product ID.` : "";
  const readinessNote = !top
    ? ""
    : top.readiness === "review"
      ? "Its readiness needs review first."
      : top.readiness === null
        ? "Its readiness is unknown: this snapshot has no readiness assessment for it."
        : "";
  const policyNote = ranked ? "The rank uses your store's sales and stock data only; it is not a Meta ad-policy check." : "";

  const base =
    n === 0
      ? `No ${population} ${snapshotPhrase}.`
      : list.status !== "ranked"
        ? `${count(n)} ${n === 1 ? populationSingular : population} ${snapshotPhrase} could not be ranked, because some Gateway product IDs in it are missing, malformed or shared.`
        : n === 1
          ? `The only ${populationSingular} ${snapshotPhrase}.`
          : `Ranked first among ${count(n)} ${population} ${snapshotPhrase}.`;
  return {
    candidates: n,
    population,
    population_singular: populationSingular,
    snapshot_phrase: snapshotPhrase,
    top_phrase: topPhrase,
    position_phrase: positionPhrase,
    order_note: orderNote,
    readiness_note: readinessNote,
    policy_note: policyNote,
    sentence: [base, orderNote, readinessNote, policyNote].filter(Boolean).join(" "),
  };
}
