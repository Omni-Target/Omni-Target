import { buildBriefPdfPayload, budgetPlanFor } from "@/lib/campaigns/brief";
import { savedMaxTestBudget } from "@/lib/budget-plan";
import { parseBriefEconomics, type BriefEconomics } from "@/lib/brief-economics";
import { parseBriefAssessment, type BriefAssessment } from "@/lib/brief-assessment";
import { buildBriefHTML } from "@/lib/brief-html-template";
import { fullBriefOf, fullBriefText } from "@/lib/full-brief";
import { omissionLines } from "@/lib/brief-omissions";
import { confirmationLines, merchantChecks } from "@/lib/meta-confirmation";
import type { BriefPDFParams } from "@/lib/brief-pdf-types";
import type { AiInsights, GeneratedCopy, StoreInsights } from "@/components/campaigns/types";

/**
 * Everything a saved brief shows that depends on its store evidence: the PDF
 * payload and HTML, the copied text, the budget plan and what the page draws.
 * Used to prove that trimming a brief (task 9) changes none of them. Tests and
 * verification only; never imported by the application.
 */
export interface BriefRenderingInput {
  storeInsights: StoreInsights | null;
  aiInsights: AiInsights | null;
  generatedCopy: GeneratedCopy;
  selectedCta: string;
  productName: string;
  brandName: string;
  goal: string;
  productPrice?: number;
  generatedAt?: string;
  gatewayInsight?: BriefPDFParams["gatewayInsight"] | null;
  isNewLaunch?: boolean;
  maxTestBudget: number | null;
  /** Phase 4: the engine's recorded economics snapshot, when the brief has one. */
  economics?: BriefEconomics | null;
  /** Phase 5: the product's recorded assessment snapshot, when the brief has one. */
  assessment?: BriefAssessment | null;
  /** Phase 6, task 6: what the ad leaves out, as the brief page works it out. */
  leftOut?: readonly string[];
  /** The points of Meta's rules no computer checked; a stored brief is rendered as not confirmed. */
  metaChecks?: readonly string[];
  selectedDuration: 7 | 14 | 30;
  selectedIntlDuration?: 7 | 14 | 30;
  selectedStrategyIndex?: number;
  selectedIntlStrategyIndex?: number;
}

export async function briefRenderings(input: BriefRenderingInput) {
  const common = {
    aiInsights: input.aiInsights,
    storeInsights: input.storeInsights,
    selectedDuration: input.selectedDuration,
    selectedIntlDuration: input.selectedIntlDuration ?? 14,
    selectedStrategyIndex: input.selectedStrategyIndex ?? 1,
    selectedIntlStrategyIndex: input.selectedIntlStrategyIndex ?? 1,
    maxTestBudget: input.maxTestBudget,
    economics: input.economics ?? null,
    assessment: input.assessment ?? null,
    gatewayInsight: input.gatewayInsight ?? null,
    leftOut: input.leftOut ?? [],
    metaChecks: input.metaChecks ?? [],
  };
  const payload = buildBriefPdfPayload({
    ...common, generatedAt: input.generatedAt, brandName: input.brandName, productName: input.productName,
    productPrice: input.productPrice, goal: input.goal, generatedCopy: input.generatedCopy, selectedCta: input.selectedCta,
    isNewLaunch: input.isNewLaunch ?? false,
  });
  const full = fullBriefOf(payload);
  return {
    payload,
    /** What the full brief's page draws. */
    full,
    html: await buildBriefHTML(payload),
    text: fullBriefText(full),
    plan: budgetPlanFor({ aiInsights: input.aiInsights, storeInsights: input.storeInsights, maxTestBudget: input.maxTestBudget, selectedDuration: input.selectedDuration }),
  };
}

type Saved = Record<string, unknown>;
const duration = (value: unknown): 7 | 14 | 30 => (value === 7 || value === 30 ? value : 14);

/** The renderings of one saved brief, with the settings it was saved with, as the brief view reads them. */
export function renderSavedBrief(brief: Saved, campaign: { product_name?: string | null; brand_name?: string | null; campaign_goal?: string | null; product_price?: string | null; cta?: string | null }) {
  const copy = (brief.generatedCopy ?? {}) as GeneratedCopy;
  return briefRenderings({
    storeInsights: (brief.storeInsights ?? null) as StoreInsights | null,
    aiInsights: (brief.aiInsights ?? null) as AiInsights | null,
    generatedCopy: copy,
    selectedCta: (brief.selectedCta ?? campaign.cta ?? copy.cta ?? "") as string,
    productName: (brief.productName ?? campaign.product_name ?? "") as string,
    brandName: (brief.brandName ?? campaign.brand_name ?? "") as string,
    goal: (brief.goal ?? campaign.campaign_goal ?? "") as string,
    productPrice: (brief.productPrice as number | undefined) ?? (campaign.product_price ? Number(campaign.product_price) : undefined),
    generatedAt: brief.generatedAt as string | undefined,
    gatewayInsight: (brief.gatewayInsight ?? null) as BriefPDFParams["gatewayInsight"] | null,
    isNewLaunch: (brief.isNewLaunch ?? false) as boolean,
    maxTestBudget: savedMaxTestBudget(brief),
    economics: parseBriefEconomics(brief.economics),
    assessment: parseBriefAssessment(brief.assessment),
    leftOut: omissionLines(brief, (brief.productName ?? campaign.product_name ?? "") as string, (brief.aiInsights as AiInsights | null | undefined)?.creative_hooks),
    metaChecks: confirmationLines(merchantChecks(brief), false),
    selectedDuration: duration(brief.selectedDuration),
    selectedIntlDuration: duration(brief.selectedIntlDuration),
    selectedStrategyIndex: (brief.selectedStrategyIndex ?? 1) as number,
    selectedIntlStrategyIndex: (brief.selectedIntlStrategyIndex ?? 1) as number,
  });
}
