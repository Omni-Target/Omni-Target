import "server-only";
import { wordingRefusal } from "@/lib/brief-omissions";
import { reviewEdit } from "@/lib/campaigns/brief-repair";
import { copyOf, decide, isRecorded, PHOTO_REFUSALS, recordDecision, savedBrief, textAt, withText, type AppliedDecision, type PhotoDecisionRequest, type PhotoRefusal, type SavedPhotoDecision } from "@/lib/photo-review";
import { rulesOf } from "./brief-rules";
import { changeBriefVersion, getBriefVersion, getCampaign, refreshChosenVersion, type TenantContext } from "./repository";

/**
 * Saves what the merchant decided about a line the photo may contradict (owner decision D24; the rules are lib/photo-review.ts).
 * No model is called and no credit is used. The new text and the record of it go to the version in one write, so neither is ever
 * saved without the other.
 */
export type PhotoDecisionOutcome =
  | { ok: true; saved: SavedPhotoDecision }
  | { ok: false; code: "not_found" | PhotoRefusal | "wording_refused" | "rules_unavailable"; messages: string[] };
const RULES_UNAVAILABLE = "We can no longer read the product details this ad was checked against, so new wording cannot be checked. Keep or remove the text instead.";

/** How often a decision is tried again when something else was saved on the brief at the same moment. */
const ATTEMPTS = 5;

type Version = NonNullable<Awaited<ReturnType<typeof getBriefVersion>>>;
type Campaign = NonNullable<Awaited<ReturnType<typeof getCampaign>>>;

const answer = (campaign: Campaign, version: Version): PhotoDecisionOutcome => {
  const { ad, data } = savedBrief(campaign, version);
  return { ok: true, saved: { copy: copyOf(ad), creative_hooks: ad.hooks, photo_review: data.photo_review } };
};

export async function savePhotoDecision(ctx: TenantContext, campaignId: string, versionId: string, request: PhotoDecisionRequest, now: Date): Promise<PhotoDecisionOutcome> {
  const campaign = await getCampaign(ctx, campaignId);
  const read = () => getBriefVersion(ctx, campaignId, versionId);
  let written: AppliedDecision["change"] = null;
  for (let attempt = 0, version = campaign && await read(); attempt < ATTEMPTS; attempt += 1, version = await read()) {
    if (!campaign || !version) return { ok: false, code: "not_found", messages: ["Not found"] };
    const { ad: found, data } = savedBrief(campaign, version);
    // Saved by an earlier click, or by the attempt before this one: the campaign's own copy may still have to follow.
    if (isRecorded(data, request)) {
      await refreshChosenVersion(ctx, campaignId);
      const after = await read();
      if (after && isRecorded(after.brief_data, request)) return answer(campaign, after);
      continue;
    }
    // Our text is there without the record: a save that was under way put the brief's earlier record back. Decide from the text as it was.
    const ad = written && textAt(found, written.field) === written.after ? withText(found, written.field, written.before) : found;
    const applied = decide({ ad, data }, request, { by: ctx.userId, at: now.toISOString() });
    if (!applied.ok) return { ok: false, code: applied.reason, messages: [PHOTO_REFUSALS[applied.reason]] };
    const { change } = applied.result;
    let offerValidUntil: string | null = null;
    if (request.decision === "edit" && change) {
      const rules = await rulesOf(ctx, campaign, version, now);
      if (!rules) return { ok: false, code: "rules_unavailable", messages: [RULES_UNAVAILABLE] };
      const review = reviewEdit(change.field, change.before, change.after, rules);
      if (review.problems.length) return { ok: false, code: "wording_refused", messages: [...new Set(review.problems.map(wordingRefusal))] };
      offerValidUntil = review.offerValidUntil;
    }
    const { headline, primaryText, description, copywriterNote } = applied.result.ad;
    const saved = await changeBriefVersion(ctx, version as { id: string; campaign_id: string; xmin: string }, {
      headline, primary_text: primaryText, description, copywriter_note: copywriterNote, brief_data: recordDecision(data, applied.result, offerValidUntil),
    });
    if (saved) written = change;
    // Written or not, the next round reads what is there: a decision counts only once it is seen in the saved brief.
  }
  throw new Error("The brief kept changing while the decision was saved.");
}
