import "server-only";
import type { BriefRules } from "@/lib/campaigns/brief-repair";
import { briefTarget, siblingCatalog } from "@/lib/insights-engine";
import type { StoreData } from "@/lib/store-data";
import { claimEvidenceFromPackage } from "@/modules/briefs/evidence-package/claim-evidence";
import { loadEvidenceSource, loadStoredEvidencePackage } from "@/modules/briefs/evidence-package/repository";
import { targetingInputsFromPackage } from "@/modules/briefs/evidence-package/targeting";
import type { BriefPolicyRecord } from "@/modules/meta-gate/constraints";
import { textRulesOf } from "@/modules/meta-gate/limits";
import { brandVoiceFor } from "@/modules/workspaces/brand-voice";
import type { getBriefVersion, getCampaign, TenantContext } from "./repository";

export type SavedVersion = NonNullable<Awaited<ReturnType<typeof getBriefVersion>>>;
export type SavedCampaign = NonNullable<Awaited<ReturnType<typeof getCampaign>>>;

/** For a merchant's own wording: the rules the version's text was held to, with its offers and policies as they are now. Null when its package is gone. */
export async function rulesOf(ctx: TenantContext, campaign: SavedCampaign, version: SavedVersion, now: Date): Promise<BriefRules | null> {
  const saved = version.brief_data as { merchantDescription?: unknown; policy?: Pick<BriefPolicyRecord, "constraints"> | null } | null;
  const pkg = version.evidence_package_sha256 ? await loadStoredEvidencePackage(version.evidence_package_sha256) : null;
  if (!pkg || pkg.workspace.id !== ctx.workspaceId) return null;
  const [voice, current] = await Promise.all([
    brandVoiceFor(ctx.workspaceId),
    loadEvidenceSource(ctx.workspaceId, ctx.userId, pkg.product.shopify_id).catch((error) => {
      console.warn("[Current mirror] It could not be read; no new offer or policy claim is allowed:", error);
      return null;
    }),
  ]);
  // The product's name, words and siblings are the package's; the store snapshot would add only sales figures.
  const { product, snapshot } = targetingInputsFromPackage(pkg, { products: [] } as unknown as StoreData, null);
  return {
    evidence: claimEvidenceFromPackage(pkg, current, now, { brandName: campaign.brand_name || "Not recorded", notes: typeof saved?.merchantDescription === "string" ? saved.merchantDescription : null }),
    target: briefTarget(product), catalog: siblingCatalog(snapshot, pkg.code_only.sibling_titles),
    meta: { textRules: textRulesOf(saved?.policy?.constraints ?? []), minimumAge: null }, voice,
  };
}
