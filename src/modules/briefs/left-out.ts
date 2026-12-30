import "server-only";
import { omissionReason } from "@/lib/brief-omissions";
import { checkClaims, type ClaimText } from "@/modules/creative/claims";
import { buildEvidencePackage, merchantDescriptionFor } from "./evidence-package/build";
import { claimEvidenceFromPackage } from "./evidence-package/claim-evidence";
import { loadEvidenceSource } from "./evidence-package/repository";

/**
 * Which of the merchant's words an ad for this product would leave out (Phase 7; Claude Design, file 01 D06), told before a credit is used.
 * The same check, against the same evidence, that the finished ad goes through. It calls no model and stores nothing.
 */
export interface LeftOutWords { claim: string; why: string }
const MOST = 12;

/** `words`: what the merchant typed for this ad; null: the description in Shopify. Null back: not a product of this workspace. */
export async function wordsLeftOut({ workspaceId, userId, productId, words, now = new Date() }: { workspaceId: string; userId: string; productId: number; words: string | null; now?: Date }): Promise<LeftOutWords[] | null> {
  const source = await loadEvidenceSource(workspaceId, userId, productId);
  if (!source) return null;
  const notes = merchantDescriptionFor(words, source);
  const pkg = buildEvidencePackage({ source, snapshot: null, capturedAt: now.toISOString(), merchantDescription: notes, versions: { copySystemPrompt: "none", modelRouting: "none" } });
  const texts: ClaimText[] = [{ surface: "headline", text: pkg.product.title }, { surface: "primary_text", text: notes ?? source.product.description_excerpt ?? "" }];
  const seen = new Map<string, LeftOutWords>();
  for (const { claim, category } of checkClaims(texts, claimEvidenceFromPackage(pkg, source, now, { brandName: null, notes })).unsupported) {
    const key = claim.toLowerCase();
    if (!seen.has(key)) seen.set(key, { claim, why: omissionReason(category) });
  }
  return [...seen.values()].slice(0, MOST);
}
