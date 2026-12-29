"use client";

import { useMemo, useState, useTransition } from "react";
import type * as React from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { useQueryClient } from "@tanstack/react-query";
import { Check, Layers } from "lucide-react";
import { cn } from "@/lib/utils";
import { BriefStep } from "@/components/campaigns/steps/brief-step";
import { BRIEFS_QUERY_KEY } from "@/components/campaigns/brief-history";
import type {
  GeneratedCopy,
  AiInsights,
  StoreInsights,
} from "@/components/campaigns/types";
import type {
  BriefPDFParams,
  CreativeHook,
  AdvantagePlusGuidance,
} from "@/lib/brief-pdf-types";
import { buildBriefPdfPayload, buildBriefText } from "@/lib/campaigns/brief";
import { savedMaxTestBudget } from "@/lib/budget-plan";
import { savedOfferValidUntil } from "@/lib/offer-validity";
import { omissionLines } from "@/lib/brief-omissions";
import { CONFIRM_FIRST, confirmationLines, merchantChecks } from "@/lib/meta-confirmation";
import { useMetaConfirmation } from "@/components/campaigns/meta-confirmation";
import { usePhotoDecision } from "@/components/campaigns/photo-review";
import { PHOTO_REVIEW_FIRST, photoReview, savedBrief } from "@/lib/photo-review";
import { parseBriefEconomics, type BriefEconomics } from "@/lib/brief-economics";
import { parseBriefAssessment, type BriefAssessment } from "@/lib/brief-assessment";

// The full-screen PDF modal is only reached on click — load its chunk on demand.
const PdfBriefModal = dynamic(
  () =>
    import("@/components/campaigns/pdf-brief-modal").then(
      (m) => m.PdfBriefModal,
    ),
  { ssr: false },
);

// Full brief context persisted at finalize time (campaigns.brief_data). Optional
// throughout: if finalize didn't run, we fall back to the campaign's columns.
interface BriefData {
  /** Phase 4: the product the economics were run for, and the recorded snapshot. */
  productShopifyId?: string | number | null;
  economics?: unknown;
  /** Phase 5: the product's recorded assessment snapshot. */
  assessment?: unknown;
  /** Phase 6, task 6: what the version's claims rest on, and the record for hooks recovered later. */
  evidence?: unknown;
  recovered_hooks_evidence?: unknown;
  /** Phase 6, task 6: what was corrected or left out. */
  corrections?: unknown;
  /** The policy assessment the version was written under, with the points no computer checked (OT-ONEOFF-01). */
  policy?: unknown;
  /** What the merchant decided about lines the photo may contradict (D24). */
  photo_review?: unknown;
  generatedAt?: string;
  brandName?: string;
  productName?: string;
  goal?: string;
  generatedCopy?: GeneratedCopy;
  selectedCta?: string;
  aiInsights?: AiInsights | null;
  creative_hooks?: CreativeHook[];
  recovered_creative_hooks?: CreativeHook[];
  advantage_plus_guidance?: AdvantagePlusGuidance;
  storeInsights?: StoreInsights | null;
  selectedStrategyIndex?: number;
  selectedIntlStrategyIndex?: number;
  selectedDuration?: 7 | 14 | 30;
  selectedIntlDuration?: 7 | 14 | 30;
  gatewayInsight?: BriefPDFParams["gatewayInsight"] | null;
  isNewLaunch?: boolean;
  productPrice?: number;
}

export interface BriefCampaign {
  id: string;
  brand_name: string | null;
  product_name: string | null;
  campaign_goal: string | null;
  headline: string | null;
  primary_text: string | null;
  description: string | null;
  cta: string | null;
  copywriter_note: string | null;
  brief_data: BriefData | null;
  media_url?: string | null;
  product_price?: string | null;
  product_description?: string | null;
}

export interface BriefVersionRow {
  brief_data?: BriefData | null;
  id: string;
  attempt_number: number;
  headline: string | null;
  primary_text: string | null;
  description: string | null;
  cta: string | null;
  copywriter_note: string | null;
  is_selected: boolean;
  /** Set once the merchant confirmed the points of Meta's rules that no computer checked. */
  policy_acknowledgement?: unknown;
}

function versionToCopy(v: BriefVersionRow): GeneratedCopy {
  return {
    headline: v.headline ?? "",
    primaryText: v.primary_text ?? "",
    description: v.description ?? "",
    cta: v.cta ?? "",
    copywriterNote: v.copywriter_note || null,
  };
}

export function BriefView({
  campaign,
  versions = [],
  initialVersionId,
}: {
  campaign: BriefCampaign;
  versions?: BriefVersionRow[];
  initialVersionId?: string | null;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  // Open on the finalized variation (or the first attempt); clicking any
  // variation in the rail switches the whole brief to it — and the active one is
  // always the "Chosen" one, so there's never more than one marked.
  const finalizedId = versions.find((v) => v.is_selected)?.id ?? null;
  const [activeVersionId, setActiveVersionId] = useState<string | null>(
    versions.find((v) => v.id === initialVersionId)?.id ?? finalizedId ?? versions[0]?.id ?? null,
  );
  const activeVersion = versions.find((v) => v.id === activeVersionId) ?? null;
  const [localRecoveredHooks, setLocalRecoveredHooks] = useState<Record<string, CreativeHook[]>>({});
  const [hooksLoading, setHooksLoading] = useState(false);
  const [hooksRetryError, setHooksRetryError] = useState<string | null>(null);

  const bd: BriefData = activeVersion?.brief_data ?? campaign.brief_data ?? {};

  // The campaign's persisted (finalized) copy — prefer the rich brief_data, fall
  // back to columns so the page still renders if only the generate-time write
  // landed.
  const persistedCopy: GeneratedCopy = useMemo(
    () =>
      bd.generatedCopy ?? {
        headline: campaign.headline ?? "",
        primaryText: campaign.primary_text ?? "",
        description: campaign.description ?? "",
        cta: campaign.cta ?? "",
        copywriterNote: campaign.copywriter_note || null,
      },
    [bd.generatedCopy, campaign],
  );

  const brandName = bd.brandName ?? campaign.brand_name ?? "";
  const productName = bd.productName ?? campaign.product_name ?? "";
  const goal = bd.goal ?? campaign.campaign_goal ?? "";
  const recoveredHooks = (activeVersionId ? localRecoveredHooks[activeVersionId] : undefined) ?? bd.recovered_creative_hooks;
  const aiInsights: AiInsights | null = useMemo(() => {
    if (bd.aiInsights) {
      return {
        ...bd.aiInsights,
        creative_hooks: recoveredHooks ?? bd.creative_hooks ?? bd.aiInsights.creative_hooks,
        creative_hooks_status: recoveredHooks?.length
          ? "generated"
          : bd.aiInsights.creative_hooks_status,
        advantage_plus_guidance:
          bd.advantage_plus_guidance ?? bd.aiInsights.advantage_plus_guidance,
      };
    }
    if (recoveredHooks || bd.creative_hooks || bd.advantage_plus_guidance) {
      return {
        creative_hooks: recoveredHooks ?? bd.creative_hooks,
        creative_hooks_status: recoveredHooks?.length ? "generated" : undefined,
        advantage_plus_guidance: bd.advantage_plus_guidance,
      } as AiInsights;
    }
    return null;
  }, [bd.aiInsights, bd.creative_hooks, bd.advantage_plus_guidance, recoveredHooks]);
  const storeInsights = bd.storeInsights ?? null;
  const gatewayInsight = bd.gatewayInsight ?? null;
  const isNewLaunch = bd.isNewLaunch ?? false;
  const offerValidUntil = savedOfferValidUntil(bd);
  const { corrections, recovered_hooks_evidence, recovered_creative_hooks } = bd;
  const leftOut = useMemo(
    () => omissionLines({ corrections, recovered_hooks_evidence, recovered_creative_hooks }, productName, aiInsights?.creative_hooks),
    [corrections, recovered_hooks_evidence, recovered_creative_hooks, productName, aiInsights],
  );
  // The points of Meta's rules the merchant confirms before copying, downloading or finishing this variation (RA-5).
  const metaConfirmation = useMetaConfirmation();
  const { policy } = bd;
  const metaChecks = useMemo(() => merchantChecks({ policy }), [policy]);
  const confirmed = metaConfirmation.isConfirmed(activeVersionId, Boolean(activeVersion?.policy_acknowledgement));
  const metaLines = useMemo(() => confirmationLines(metaChecks, confirmed), [metaChecks, confirmed]);
  // What the photo may contradict (D24). After an answer the page is read again, so it shows what is saved.
  const [refreshing, startRefresh] = useTransition();
  const photoDecision = usePhotoDecision((versionId) => {
    setLocalRecoveredHooks((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== versionId)));
    startRefresh(() => router.refresh());
  });
  const saved = useMemo(() => savedBrief(campaign, activeVersion), [campaign, activeVersion]);
  const review = useMemo(() => photoReview(saved), [saved]);
  const photoLocked = review.open.length > 0;
  const productPrice = bd.productPrice ?? (campaign.product_price ? Number(campaign.product_price) : undefined);

  // The copy shown + exported is whichever variation is being viewed.
  const displayedCopy: GeneratedCopy = activeVersion
    ? versionToCopy(activeVersion)
    : persistedCopy;
  const displayedCta =
    activeVersion && activeVersion.id !== finalizedId
      ? displayedCopy.cta
      : (bd.selectedCta ?? campaign.cta ?? displayedCopy.cta);

  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [selectedStrategyIndex, setSelectedStrategyIndex] = useState(
    bd.selectedStrategyIndex ?? 1,
  );
  const [selectedIntlStrategyIndex, setSelectedIntlStrategyIndex] = useState(
    bd.selectedIntlStrategyIndex ?? 1,
  );
  const [selectedDuration, setSelectedDuration] = useState<7 | 14 | 30>(
    bd.selectedDuration ?? 14,
  );
  const [selectedIntlDuration, setSelectedIntlDuration] = useState<7 | 14 | 30>(
    bd.selectedIntlDuration ?? 14,
  );
  // S0.6: the merchant's own maximum test budget (the only budget amount shown).
  const [maxTestBudget, setMaxTestBudget] = useState<number | null>(
    savedMaxTestBudget(bd),
  );
  // Phase 4: the engine's recorded economics for the brief's product. They are recalculated on the server when
  // the merchant changes the limit or the test length; nothing is computed here.
  const hasEconomics = bd.productShopifyId !== undefined && bd.productShopifyId !== null;
  const [economics, setEconomics] = useState<BriefEconomics | null>(parseBriefEconomics(bd.economics));
  // Phase 5: the product's recorded assessment, made again on the server with each recalculation.
  const [assessment, setAssessment] = useState<BriefAssessment | null>(parseBriefAssessment(bd.assessment));
  const [recalculating, setRecalculating] = useState(false);
  const recalculate = async (limit: number | null | undefined, days: 7 | 14 | 30, confirmZeroCost = false) => {
    if (!hasEconomics) return;
    setRecalculating(true);
    try {
      const response = await fetch("/api/economics/brief", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ campaignId: campaign.id, testDays: days, ...(limit === undefined ? {} : { maxTestBudget: limit }),
          ...(confirmZeroCost ? { confirmZeroCost: true } : {}) }),
      });
      if (response.ok) {
        const body = (await response.json()) as { economics?: unknown; assessment?: unknown };
        setEconomics(parseBriefEconomics(body.economics));
        if (body.assessment !== undefined) setAssessment(parseBriefAssessment(body.assessment));
      }
    } finally {
      setRecalculating(false);
    }
  };
  const changeMaxTestBudget = (value: number | null) => {
    setMaxTestBudget(value);
    void recalculate(value, selectedDuration);
  };
  const changeDuration: React.Dispatch<React.SetStateAction<7 | 14 | 30>> = (value) => {
    const days = typeof value === "function" ? value(selectedDuration) : value;
    setSelectedDuration(days);
    void recalculate(undefined, days);
  };
  const [modalOpen, setModalOpen] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [saveError, setSaveError] = useState("");

  // PDF params for the currently viewed variation — the modal builds the PDF
  // from this (preview + download are the same document).
  const pdfParams = useMemo(
    () =>
      buildBriefPdfPayload({
        generatedAt: bd.generatedAt,
        brandName,
        productName,
        productPrice,
        goal,
        generatedCopy: displayedCopy,
        selectedCta: displayedCta,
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
        leftOut,
        metaChecks: metaLines,
      }),
    [
      maxTestBudget,
      economics,
      assessment,
      bd.generatedAt,
      brandName,
      productName,
      productPrice,
      goal,
      displayedCopy,
      displayedCta,
      aiInsights,
      storeInsights,
      selectedDuration,
      selectedIntlDuration,
      selectedStrategyIndex,
      selectedIntlStrategyIndex,
      gatewayInsight,
      isNewLaunch,
      offerValidUntil,
      leftOut,
      metaLines,
    ],
  );

  const handleCopy = (text: string, field: string) => {
    if (photoLocked) return;
    navigator.clipboard.writeText(text);
    setCopiedField(field);
    setTimeout(() => setCopiedField(null), 1500);
  };

  const handleCopyBrief = () => {
    if (photoLocked) return setSaveError(PHOTO_REVIEW_FIRST);
    const briefText = buildBriefText({
      generatedCopy: displayedCopy,
      selectedCta: displayedCta,
      aiInsights,
      storeInsights,
      goal,
      selectedStrategyIndex,
      selectedIntlStrategyIndex,
      selectedDuration,
      selectedIntlDuration,
      gatewayInsight,
      maxTestBudget,
      economics,
      assessment,
      offerValidUntil,
      leftOut,
      metaChecks: metaLines,
    });
    navigator.clipboard.writeText(briefText);
    setCopiedField("full-brief");
    setTimeout(() => setCopiedField(null), 2000);
  };

  const handleRetryHooks = async () => {
    if (hooksLoading || !activeVersionId) return;
    setHooksLoading(true);
    setHooksRetryError(null);
    try {
      const response = await fetch("/api/campaigns/generate/targeting", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productName,
          productDescription: campaign.product_description ?? undefined,
          productPrice,
          campaignId: campaign.id,
          versionId: activeVersionId,
        }),
      });
      const result = await response.json();
      if (!response.ok || !Array.isArray(result.creative_hooks) || result.creative_hooks.length === 0) {
        throw new Error(result.error || "Could not generate usable hooks. Please try again.");
      }
      setLocalRecoveredHooks((current) => ({ ...current, [activeVersionId]: result.creative_hooks }));
      metaConfirmation.hooksChanged(activeVersionId);
      queryClient.invalidateQueries({ queryKey: BRIEFS_QUERY_KEY });
      router.refresh();
    } catch (error) {
      setHooksRetryError(error instanceof Error ? error.message : "Could not generate hooks. Please try again.");
    } finally {
      setHooksLoading(false);
    }
  };

  // Finalize the chosen variation before leaving this page.
  const handleFinalize = async () => {
    if (metaChecks.length && !confirmed) return setSaveError(CONFIRM_FIRST);
    setFinalizing(true);
    setSaveError("");
    try {
      const response = await fetch(`/api/campaigns/${campaign.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          versionId: activeVersionId,
          copy: displayedCopy,
          status: "complete",
          briefData: { ...bd, selectedStrategyIndex, selectedIntlStrategyIndex, selectedDuration, selectedIntlDuration, selectedCta: displayedCta, maxTestBudget },
        }),
      });
      if (!response.ok) throw new Error("Save failed");
      queryClient.invalidateQueries({ queryKey: BRIEFS_QUERY_KEY });
    } catch (err) {
      setSaveError("Your brief could not be saved. Please retry.");
      return;
    } finally {
      setFinalizing(false);
    }
    router.push("/dashboard");
  };

  const hasRail = versions.length > 0;

  return (
    <>
      {saveError && <p role="alert" className="mb-4 text-red-600">{saveError}</p>}
      <div
        className={cn(
          hasRail &&
            "grid gap-8 lg:grid-cols-[15rem_minmax(0,1fr)] lg:items-start",
        )}
      >
        {hasRail && (
          <aside className="lg:sticky lg:top-24">
            <div className="mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-subtle-foreground">
              <Layers className="size-3.5" /> Variations
            </div>
            <div className="flex flex-col gap-1.5">
              {versions.map((v) => {
                const isActive = v.id === activeVersionId;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => {
                      setActiveVersionId(v.id);
                      const context = v.brief_data ?? campaign.brief_data;
                      setSelectedStrategyIndex(context?.selectedStrategyIndex ?? 1);
                      setSelectedIntlStrategyIndex(context?.selectedIntlStrategyIndex ?? 1);
                      setSelectedDuration(context?.selectedDuration ?? 14);
                      setSelectedIntlDuration(context?.selectedIntlDuration ?? 14);
                      setMaxTestBudget(savedMaxTestBudget(context));
                    }}
                    aria-current={isActive ? "true" : undefined}
                    className={cn(
                      "flex items-center justify-between rounded-xl border px-3 py-2.5 text-left text-sm font-medium transition-colors",
                      isActive
                        ? "border-brand-300 bg-brand-50 text-brand-700 shadow-xs"
                        : "border-border bg-surface text-muted-foreground hover:border-border-strong hover:bg-surface-subtle",
                    )}
                  >
                    <span>Variation {v.attempt_number}</span>
                    {isActive && (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600">
                        <Check className="size-3.5" /> Chosen
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              Click a variation to preview it — the PDF exports the one
              you&apos;re viewing.
            </p>
          </aside>
        )}

        <div className="min-w-0">
          <BriefStep
            className={hasRail ? "w-full" : "mx-auto max-w-3xl"}
            generatedCopy={displayedCopy}
            copiedField={copiedField}
            onCopy={handleCopy}
            selectedCta={displayedCta}
            storeInsights={storeInsights}
            aiInsights={aiInsights}
            loadingAiInsights={false}
            hooksLoading={hooksLoading}
            onRetryHooks={activeVersionId ? handleRetryHooks : undefined}
            hooksRetryError={hooksRetryError}
            goal={goal}
            selectedStrategyIndex={selectedStrategyIndex}
            setSelectedStrategyIndex={setSelectedStrategyIndex}
            selectedIntlStrategyIndex={selectedIntlStrategyIndex}
            setSelectedIntlStrategyIndex={setSelectedIntlStrategyIndex}
            selectedDuration={selectedDuration}
            setSelectedDuration={hasEconomics ? changeDuration : setSelectedDuration}
            selectedIntlDuration={selectedIntlDuration}
            setSelectedIntlDuration={setSelectedIntlDuration}
            isDownloadingPdf={false}
            onDownloadPdf={() => (photoLocked ? setSaveError(PHOTO_REVIEW_FIRST) : setModalOpen(true))}
            onCopyBrief={handleCopyBrief}
            onCreateNew={() => router.push("/campaigns")}
            gatewayInsight={gatewayInsight}
            productPrice={productPrice}
            maxTestBudget={maxTestBudget}
            setMaxTestBudget={hasEconomics ? changeMaxTestBudget : setMaxTestBudget}
            economics={economics}
            assessment={assessment}
            offerValidUntil={offerValidUntil}
            leftOut={leftOut}
            confirmation={activeVersionId ? {
              checks: metaChecks, confirmed, busy: metaConfirmation.busy, error: metaConfirmation.error,
              onConfirm: () => void metaConfirmation.confirm(campaign.id, activeVersionId),
            } : undefined}
            photoReview={activeVersionId ? {
              review, ad: saved.ad, photoUrl: campaign.media_url ?? null, busy: photoDecision.busy || refreshing, messages: photoDecision.messagesFor(activeVersionId),
              onDecide: (request) => void photoDecision.decide(campaign.id, activeVersionId, request),
            } : undefined}
            recalculating={recalculating}
            onConfirmZeroCost={hasEconomics ? () => void recalculate(undefined, selectedDuration, true) : undefined}
          />
        </div>
      </div>

      {modalOpen && !photoLocked && (
        <PdfBriefModal
          open
          brief={{ campaignId: campaign.id, versionId: activeVersionId }}
          params={pdfParams}
          onFinalize={handleFinalize}
          finalizing={finalizing}
        />
      )}
    </>
  );
}
