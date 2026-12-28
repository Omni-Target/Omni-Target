// Phase 6, Check A (task 5's live structure check): one probe per answer format the app asks Anthropic for. Each goes
// through the app's own function for that step, so the request is the one a brief makes. The hooks-only retry is here
// because the brief route never makes it, and the correction because the route makes it only when a draft breaks a rule.
import { renderNameRule } from "@/lib/campaigns/brief-context";
import { COPY_SYSTEM } from "@/lib/campaigns/copy-prompt";
import { briefTarget, finalRead, finishBrief, generateCreativeHooksOnly, generateTargetingProfile, siblingCatalog, type BriefWriting } from "@/lib/insights-engine";
import type { StoreData } from "@/lib/store-data";
import { buildEvidencePackage, type EvidenceSource } from "@/modules/briefs/evidence-package/build";
import { claimEvidenceFromPackage } from "@/modules/briefs/evidence-package/claim-evidence";
import { packagePerformanceMetrics } from "@/modules/briefs/evidence-package/performance-metrics";
import { copyPromptInputFromPackage, renderCopyPrompt } from "@/modules/briefs/evidence-package/prompt";
import { targetingInputsFromPackage } from "@/modules/briefs/evidence-package/targeting";
import { CTA_LABELS } from "@/modules/creative/cta";
import { copyContract, type CopyOutput, type HookOutput } from "@/modules/creative/output-schema";
import { callModel, MODEL_BUDGET_MS, startGenerationRun, type GenerationRun } from "@/platform/ai/gateway";
import type { ModelStep } from "@/platform/ai/models";
import { evidenceSourceFor, loadCases, snapshotFor, type EvalCase } from "../dataset/build.mjs";

/** Two invented products, so each format is asked for twice, about different things. */
export const PROBE_CASE_IDS = ["rich-description", "quantified-specs"] as const;

const ANGLE = "The product's own details, shown up close";
/** Breaks the claim rules whatever the product is, so the correction is always asked for. */
const COPY_TO_CORRECT: CopyOutput = {
  headline: "Certified organic and selling fast",
  primaryText: "Some mornings need one less decision. Keep it by the door and reach for it first.",
  description: "Made for the days you use it most.",
  cta: "Shop Now", copywriterNote: null, angleUsed: ANGLE,
};
const HOOKS: HookOutput[] = [
  { angle: "Problem / Friction", visual_cue: "Hands clear a cluttered shelf at dawn.", on_screen_text: "Clear the morning mess", primary_text_hook: "Start the day with one less thing to look for." },
  { angle: "Identity / Status", visual_cue: "A slow pan across a sunlit room.", on_screen_text: "Part of your routine", primary_text_hook: "Keep it where you reach for it first." },
  { angle: "Usability / Transformation", visual_cue: "Close on the product in one hand.", on_screen_text: "Ready when you are", primary_text_hook: "Pick it up and go." },
];

function inputsFor(evalCase: EvalCase) {
  const at = new Date();
  const snapshot = snapshotFor(evalCase) as unknown as StoreData;
  const source = evidenceSourceFor(evalCase, { workspaceId: "eval-workspace", shopKey: 1 }) as unknown as EvidenceSource;
  const notes = String(evalCase.product.description ?? "") || null;
  const pkg = buildEvidencePackage({ source, snapshot, capturedAt: at.toISOString(), merchantDescription: notes, versions: { copySystemPrompt: "sha256:eval", modelRouting: "eval" } });
  const brandName = String(evalCase.store.name);
  const { product } = targetingInputsFromPackage(pkg, snapshot, null);
  const rules = { target: briefTarget(product), catalog: siblingCatalog(snapshot, pkg.code_only.sibling_titles) };
  const evidenceAt = (now: Date) => claimEvidenceFromPackage(pkg, source, now, { brandName, notes });
  const campaign = { brandName, goal: "Drive Website Sales", audience: "Broad", tone: "Let AI decide" };
  const writing: BriefWriting = { rulesAt: (now) => ({ evidence: evidenceAt(now), ...rules }), context: { campaign: { ...campaign, notes }, decisions: null } };
  const metrics = packagePerformanceMetrics({ pkg, snapshot, reference: { shopKey: 1, computedAt: null }, targeting: "generated" });
  const copyPrompt = renderCopyPrompt(copyPromptInputFromPackage(pkg, { ...campaign, decisions: null, nameRule: renderNameRule(evidenceAt(at)), media: "none" }, notes, metrics));
  return { snapshot, product, writing, copyPrompt };
}

type Inputs = ReturnType<typeof inputsFor>;
const SEND: Readonly<Record<ModelStep, (inputs: Inputs, run: GenerationRun) => Promise<unknown>>> = {
  // Every button, so the longest list of permitted values is the one that is tried.
  copy: ({ copyPrompt }, run) => callModel("copy", { system: COPY_SYSTEM, messages: [{ role: "user", content: [{ type: "text", text: copyPrompt }] }], output: copyContract(CTA_LABELS) }, run),
  targeting: ({ snapshot, product, writing }, run) => generateTargetingProfile(snapshot, 1, 0, "eval-user", product, ANGLE, run, writing),
  copy_retry: ({ writing }, run) => finishBrief({ copy: COPY_TO_CORRECT, hooks: HOOKS }, writing, run),
  // May be followed by one correction, as in the app, when the hooks it writes break a rule. This and the one before it end
  // with the final read, as every brief does.
  hooks_recovery: ({ product, writing }, run) => generateCreativeHooksOnly(product, ANGLE, writing, run),
  final_read: ({ writing }, run) => finalRead({ copy: { ...COPY_TO_CORRECT, headline: "Ready for the day" }, hooks: HOOKS }, writing.rulesAt(new Date()), run),
};

export interface Probe { key: string; step: ModelStep; caseId: string; send: () => Promise<unknown> }

/** The probes, two for each format, in the order they are sent. */
export function probes(): Probe[] {
  const cases = loadCases({ includeStaging: false });
  const inputs = PROBE_CASE_IDS.map((id) => ({ id, inputs: inputsFor(cases.find((one) => one.id === id)!) }));
  return (Object.keys(SEND) as ModelStep[]).flatMap((step) => inputs.map(({ id, inputs: given }) => {
    const key = `${step}:${id}`;
    return {
      key, step, caseId: id,
      send: () => SEND[step](given, startGenerationRun({
        requestId: key, workspaceId: null, userId: "eval-user", budgetMs: step === "hooks_recovery" ? MODEL_BUDGET_MS.hooks : MODEL_BUDGET_MS.brief,
      })),
    };
  }));
}
