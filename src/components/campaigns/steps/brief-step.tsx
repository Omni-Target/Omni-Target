import type * as React from "react";
import { Check, Copy, Download, Sparkles } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { CopyField } from "../copy-field";
import { CreativeHooksCard } from "../creative-hooks-card";
import { TargetingSummary } from "../targeting-summary";
import { BudgetPlanner } from "../budget-planner";
import type { BriefEconomics } from "@/lib/brief-economics";
import type { BriefAssessment } from "@/lib/brief-assessment";
import { ReadinessCard } from "../assessment-panels";
import type { GeneratedCopy, AiInsights, StoreInsights } from "../types";
import type { BriefPDFParams } from "@/lib/brief-pdf-types";
import { offerValidityText } from "@/lib/offer-validity";
import { MetaConfirmation, type MetaConfirmationProps } from "../meta-confirmation";
import { OmissionsNotice } from "../omissions-notice";
import { isPhotoLocked, PhotoReview, type PhotoReviewProps } from "../photo-review";

export interface BriefStepProps {
  generatedCopy: GeneratedCopy;
  copiedField: string | null;
  onCopy: (text: string, field: string) => void;
  selectedCta: string;
  storeInsights: StoreInsights | null;
  aiInsights: AiInsights | null;
  loadingAiInsights: boolean;
  hooksLoading?: boolean;
  onRetryHooks?: () => void;
  hooksRetryError?: string | null;
  goal: string;
  selectedStrategyIndex: number;
  setSelectedStrategyIndex: React.Dispatch<React.SetStateAction<number>>;
  selectedIntlStrategyIndex?: number;
  setSelectedIntlStrategyIndex?: React.Dispatch<React.SetStateAction<number>>;
  selectedDuration: 7 | 14 | 30;
  setSelectedDuration: React.Dispatch<React.SetStateAction<7 | 14 | 30>>;
  selectedIntlDuration?: 7 | 14 | 30;
  setSelectedIntlDuration?: React.Dispatch<React.SetStateAction<7 | 14 | 30>>;
  isDownloadingPdf: boolean;
  onDownloadPdf: () => void;
  onCopyBrief: () => void;
  onCreateNew: () => void;
  gatewayInsight?: BriefPDFParams["gatewayInsight"] | null;
  productPrice?: number;
  /** S0.6: the merchant's maximum total test budget (null = not set). */
  maxTestBudget?: number | null;
  setMaxTestBudget?: (value: number | null) => void;
  /** Phase 4: the engine's recorded economics for the brief's product, and whether they are being recalculated. */
  economics?: BriefEconomics | null;
  /** Phase 5: the product's recorded assessment (readiness, locations and channels from Shopify, and interests Meta confirmed). */
  assessment?: BriefAssessment | null;
  recalculating?: boolean;
  onConfirmZeroCost?: () => void;
  /** Phase 6, task 6: when the earliest offer the copy states ends. */
  offerValidUntil?: string | null;
  leftOut?: readonly string[];
  /** Absent when Meta's rules leave the merchant nothing to confirm (RA-5). */
  confirmation?: MetaConfirmationProps;
  /** Absent when the brief is not a saved version. What the photo may contradict, for the merchant to decide (D24). */
  photoReview?: PhotoReviewProps;
  // Outer container class — defaults to a centered narrow column; the durable
  // /campaigns/[id] page overrides it to fill the width beside its rail.
  className?: string;
}

/** Final "Your campaign brief is ready" step — copy, creative hooks, targeting, budget, exports. */
export function BriefStep({
  generatedCopy,
  copiedField,
  onCopy,
  selectedCta,
  storeInsights,
  aiInsights,
  loadingAiInsights,
  hooksLoading,
  onRetryHooks,
  hooksRetryError,
  goal,
  selectedStrategyIndex,
  selectedIntlStrategyIndex,
  selectedDuration,
  setSelectedDuration,
  isDownloadingPdf,
  onDownloadPdf,
  onCopyBrief,
  onCreateNew,
  gatewayInsight,
  maxTestBudget = null,
  setMaxTestBudget,
  economics = null,
  assessment = null,
  recalculating = false,
  onConfirmZeroCost,
  offerValidUntil = null,
  leftOut = [],
  confirmation,
  photoReview,
  className = "mx-auto max-w-3xl",
}: BriefStepProps) {
  const isGateway = gatewayInsight?.currentProductClassification === "Gateway";
  const offerValidity = offerValidityText(offerValidUntil);
  const locked = isPhotoLocked(photoReview) || (confirmation !== undefined && confirmation.checks.length > 0 && !confirmation.confirmed);
  const hooksMissing = (aiInsights?.creative_hooks_status ?? aiInsights?.generation_status) === "fallback";

  return (
    <div className={className}>
      <div className="mb-8">
        <h1 className="text-2xl font-semibold tracking-[-0.02em] text-foreground sm:text-3xl">
          {hooksMissing ? "Your ad copy and campaign plan are ready" : "Your campaign brief is ready"}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {hooksMissing
            ? "Retry the creative hooks below before using this as a complete campaign brief."
            : "Take this into Meta Ads Manager to set up your Advantage+ campaign."}
        </p>
      </div>

      {isGateway && (
        <div className="mb-6 flex items-start gap-3.5 rounded-2xl border border-brand-200 bg-brand-50/60 p-4.5 shadow-xs">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-brand-600 text-white shadow-xs">
            <Sparkles className="size-4" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-brand-950">
                First-order gateway signal
              </span>
              <span className="rounded-full bg-brand-200/80 px-2 py-0.5 text-[11px] font-semibold text-brand-800">
                Historical order evidence
              </span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-brand-800">
              {gatewayInsight?.productDecision?.role_reason || "This product appears in first-time buyers’ orders. Review the evidence and readiness before a cold-acquisition test."}
            </p>
            {gatewayInsight?.firstTimeBuyerRatio ? (() => {
              const ftbPct = Math.round(gatewayInsight.firstTimeBuyerRatio * 100);
              const totalCust = gatewayInsight.uniqueCustomerCount ?? gatewayInsight.unitsSold ?? gatewayInsight.orderCount;
              const ftbCount =
                gatewayInsight.firstTimeBuyerCount ??
                (totalCust && gatewayInsight.firstTimeBuyerRatio
                  ? Math.round(totalCust * gatewayInsight.firstTimeBuyerRatio)
                  : undefined);
              const detailStr =
                ftbCount && totalCust
                  ? `${ftbCount} of ${totalCust} buyers (${ftbPct}%) chose this item as their very first purchase from your store.`
                  : `${ftbPct}% of customers who bought this item chose it as their very first purchase.`;

              return (
                <div className="mt-2.5 rounded-lg border border-emerald-200 bg-emerald-50/80 p-2.5 text-xs text-emerald-900 leading-relaxed">
                  <strong className="font-semibold text-emerald-950">First-purchase evidence:</strong>{" "}
                  <span>{detailStr}</span>
                </div>
              );
            })() : null}
            {gatewayInsight?.productDecision?.test_readiness !== "planning_candidate" && gatewayInsight?.productDecision && (
              <p className="mt-2 text-xs font-medium text-amber-900">Review before spend: {gatewayInsight.productDecision.readiness_reasons.join(" ")}</p>
            )}
          </div>
        </div>
      )}

      <div className="space-y-6">
        {photoReview && <PhotoReview {...photoReview} />}
        {confirmation && <MetaConfirmation {...confirmation} waiting={isPhotoLocked(photoReview)} />}
        <Card className="p-6">
          <h3 className="mb-5 text-sm font-semibold uppercase tracking-widest text-subtle-foreground">
            Ad copy
          </h3>
          {offerValidity && <Alert variant="neutral" className="mb-4">{offerValidity}</Alert>}
          <OmissionsNotice lines={leftOut} className="mb-4" />
          <div className="space-y-4">
            <CopyField
              label="Headline"
              value={generatedCopy.headline}
              fieldKey="brief-headline"
              copiedField={copiedField}
              onCopy={onCopy}
              locked={locked}
              emphasis="strong"
            />
            <CopyField
              label="Primary text"
              value={generatedCopy.primaryText}
              fieldKey="brief-primary"
              copiedField={copiedField}
              onCopy={onCopy}
              locked={locked}
            />
            {generatedCopy.description && (
              <CopyField
                label="Description"
                value={generatedCopy.description}
                fieldKey="brief-desc"
                copiedField={copiedField}
                onCopy={onCopy}
                locked={locked}
                emphasis="muted"
              />
            )}
            <CopyField
              label="Call to action"
              value={selectedCta || generatedCopy.cta}
              fieldKey="brief-cta"
              copiedField={copiedField}
              onCopy={onCopy}
              locked={locked}
              emphasis="strong"
            />
          </div>
        </Card>

        <CreativeHooksCard
          hooks={aiInsights?.creative_hooks}
          loading={hooksLoading ?? loadingAiInsights}
          generationStatus={aiInsights?.creative_hooks_status ?? aiInsights?.generation_status}
          onRetry={onRetryHooks}
          retryError={hooksRetryError}
          locked={locked}
        />

        <TargetingSummary
          storeInsights={storeInsights}
          aiInsights={aiInsights}
          loadingAiInsights={loadingAiInsights}
          selectedStrategyIndex={selectedStrategyIndex}
          selectedIntlStrategyIndex={selectedIntlStrategyIndex}
          goal={goal}
          assessment={assessment}
        />

        {assessment && <ReadinessCard assessment={assessment} />}

        <BudgetPlanner
          key={String(maxTestBudget ?? "")}
          aiInsights={aiInsights}
          storeInsights={storeInsights}
          selectedDuration={selectedDuration}
          setSelectedDuration={setSelectedDuration}
          maxTestBudget={maxTestBudget}
          setMaxTestBudget={setMaxTestBudget ?? (() => {})}
          economics={economics}
          assessment={assessment}
          recalculating={recalculating}
          onConfirmZeroCost={onConfirmZeroCost}
        />

        {Boolean(
          (storeInsights?.orders?.peak_days &&
            storeInsights.orders.peak_days.length > 0) ||
            aiInsights?.timing?.launch_recommendation
        ) && (
          <Card className="p-6">
            <h3 className="mb-5 text-sm font-semibold uppercase tracking-widest text-subtle-foreground">
              Campaign schedule &amp; expectations
            </h3>
            {aiInsights?.timing?.launch_recommendation ? (
              <div className="mb-4">
                <span className="text-[0.6875rem] font-semibold uppercase tracking-wider text-faint-foreground">
                  Launch schedule
                </span>
                <p className="mt-1 text-sm text-foreground">
                  {aiInsights.timing.launch_recommendation}
                </p>
              </div>
            ) : null}
            {storeInsights?.orders?.peak_days &&
            storeInsights.orders.peak_days.length > 0 ? (
              <div className="mb-4">
                <span className="text-[0.6875rem] font-semibold uppercase tracking-wider text-faint-foreground">
                  Peak store buying days
                </span>
                <p className="mt-1 text-sm text-foreground">
                  {storeInsights.orders.peak_days.join(" · ")}
                </p>
              </div>
            ) : null}
            {aiInsights?.timing?.reasoning ? (
              <p className="text-xs text-subtle-foreground">
                {aiInsights.timing.reasoning}
              </p>
            ) : null}
          </Card>
        )}

        <div className="space-y-3 pt-2">
          <Button
            size="xl"
            className="w-full"
            isLoading={isDownloadingPdf}
            disabled={locked}
            onClick={onDownloadPdf}
          >
            {!isDownloadingPdf && <Download className="size-4" />}
            {isDownloadingPdf ? "Preparing…" : "Generate PDF brief"}
          </Button>
          <Button variant="secondary" className="w-full" disabled={locked} onClick={onCopyBrief}>
            {copiedField === "full-brief" ? (
              <>
                <Check className="size-4" /> Copied
              </>
            ) : (
              <>
                <Copy className="size-4" /> Copy brief to clipboard
              </>
            )}
          </Button>
          <Button variant="ghost" className="w-full" onClick={onCreateNew}>
            Create new brief
          </Button>
        </div>
      </div>
    </div>
  );
}
