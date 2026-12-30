import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api/require-user";
import { finalizeBriefVersion, getBriefVersions, getCampaign, saveVersionFigures, tenantFor } from "@/modules/campaigns/repository";
import { computeBudgetPlan, normalizeMaxTotalBudget, savedMaxTestBudget } from "@/lib/budget-plan";
import { economicsForBrief } from "@/modules/economics/brief-run";
import { assessmentForBrief } from "@/modules/intelligence/assessment-service";
import { constrainForBrief } from "@/modules/meta-gate/constraints";
import { CONFIRM_FIRST, needsConfirmation } from "@/lib/meta-confirmation";
import { lineEditsIn } from "@/lib/line-edit";
import { hasPhotoFindings } from "@/lib/photo-review";

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const authResult = await requireUser();
  if (!authResult.ok) return authResult.response;
  const { userId } = authResult;
  const { id } = await params;
  const tenant = await tenantFor(userId);
  const campaign = tenant ? await getCampaign(tenant, id) : null;
  if (!tenant || !campaign) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const versions = await getBriefVersions(tenant, id);
  const version = versions.find((v) => v.id === body.versionId) ??
    (!body.versionId ? versions.find((v) => v.is_selected) : undefined);
  if (!version) return NextResponse.json({ error: "Version not found" }, { status: 404 });
  const context = body.briefData;
  if (context && (typeof context !== "object" || Array.isArray(context))) {
    return NextResponse.json({ error: "Invalid brief context" }, { status: 400 });
  }
  // The policy record, hooks written later (0072), the merchant's answers about the photo (D24), the lines they changed and how often the writer was asked are saved by the
  // server alone: a browser's copy of them is never stored. Nor are the hooks of a brief where either can have changed one.
  for (const key of ["policy", "recovered_creative_hooks", "recovered_hooks_evidence", "photo_review", "line_edits", "line_rewrites", "figures_saved_at", ...(hasPhotoFindings(version.brief_data) || lineEditsIn(version.brief_data).length ? ["creative_hooks"] : [])]) if (context) delete context[key];
  // A brief with a rule of Meta's that no computer checked is not finished until its creator confirms it (RA-5).
  if (body.status === "complete" && needsConfirmation(version)) return NextResponse.json({ error: CONFIRM_FIRST, code: "policy_confirmation_needed" }, { status: 409 });
  for (const key of ["selectedDuration", "selectedIntlDuration"]) {
    if (context?.[key] !== undefined && ![7, 14, 30].includes(context[key])) {
      return NextResponse.json({ error: "Invalid duration" }, { status: 400 });
    }
  }
  for (const key of ["selectedStrategyIndex", "selectedIntlStrategyIndex"]) {
    if (context?.[key] !== undefined && ![0, 1, 2].includes(context[key])) {
      return NextResponse.json({ error: "Invalid strategy" }, { status: 400 });
    }
  }
  // Phase 4: a brief linked to a product gets its economics and budget recomputed here by the engine, with the
  // merchant's maximum for this test saved as the product's own limit. The product comes from the saved brief,
  // never from the request, and no client-sent amount is ever stored.
  const savedProductId = (campaign.brief_data as { productShopifyId?: unknown } | null)?.productShopifyId;
  let economics: Awaited<ReturnType<typeof economicsForBrief>> | undefined;
  let assessment: Awaited<ReturnType<typeof assessmentForBrief>> | undefined;
  if (context && savedProductId !== undefined && savedProductId !== null) {
    const explicitMax = context.maxTestBudget;
    const parsed = explicitMax === undefined || explicitMax === null || explicitMax === "" ? null : normalizeMaxTotalBudget(explicitMax);
    if (explicitMax !== undefined && explicitMax !== null && explicitMax !== "" && parsed === null) {
      return NextResponse.json({ error: "Invalid maximum test budget" }, { status: 400 });
    }
    economics = await economicsForBrief({ userId, productId: savedProductId as string | number, testDays: context.selectedDuration,
      testLimit: explicitMax === undefined ? undefined : parsed });
    // Phase 5: the product's assessment, made again from the new run, on the server; a client-sent one is never stored.
    // The brief's policy limits still hold: places it left out are not suggested again (OT-ONEOFF-01).
    assessment = constrainForBrief(await assessmentForBrief({ userId, productId: savedProductId, economics }), version.brief_data);
    context.productShopifyId = savedProductId;
    context.economics = economics;
    context.assessment = assessment;
    delete context.maxTestBudget;
    delete context.budget_plan;
  } else if (context) {
    // S0.6 (briefs saved before Phase 4): the stored budget plan is computed here from the merchant's own
    // maximum test budget — never taken from client-sent amounts. Currency comes from the saved campaign.
    delete context.economics;
    delete context.assessment;
    const explicitMax = context.maxTestBudget;
    if (explicitMax !== undefined && explicitMax !== null && explicitMax !== "" && normalizeMaxTotalBudget(explicitMax) === null) {
      return NextResponse.json({ error: "Invalid maximum test budget" }, { status: 400 });
    }
    // An explicit value (or null/"" to clear) is the merchant's edit. Callers
    // that do not send one — e.g. saving a newly generated variation — keep the
    // cap already on this brief or campaign instead of silently resetting it.
    const maxTotalBudget = explicitMax !== undefined
      ? explicitMax
      : savedMaxTestBudget(context) ?? savedMaxTestBudget(campaign.brief_data);
    const saved = (campaign.brief_data ?? {}) as {
      storeInsights?: { store?: { currency?: string; currency_symbol?: string } };
      aiInsights?: { budget?: { currency?: string; currency_symbol?: string } };
    };
    context.budget_plan = computeBudgetPlan({
      currency: saved.storeInsights?.store?.currency ?? saved.aiInsights?.budget?.currency,
      currencySymbol: saved.storeInsights?.store?.currency_symbol ?? saved.aiInsights?.budget?.currency_symbol,
      maxTotalBudget,
      durationDays: context.selectedDuration,
    });
    delete context.maxTestBudget;
  }
  try {
    if (economics && assessment) await saveVersionFigures(tenant, id, version.id, { economics, assessment }, new Date());
    await finalizeBriefVersion(tenant, id, version.id, context, body.copy, body.status);
    return NextResponse.json({ ok: true, id, ...(economics ? { economics } : {}), ...(assessment ? { assessment } : {}) });
  } catch (error) {
    console.error("Brief save failed", error);
    return NextResponse.json({ error: "Your brief could not be saved. Please retry." }, { status: 503 });
  }
}
