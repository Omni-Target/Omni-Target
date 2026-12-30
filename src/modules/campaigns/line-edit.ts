import "server-only";
import { wordingRefusal } from "@/lib/brief-omissions";
import { reviewEdit } from "@/lib/campaigns/brief-repair";
import { applyLineEdit, isLineRecorded, LINE_REFUSALS, recordLineEdit, type AppliedLine, type LineEditRequest, type LineRefusal, type SavedLine } from "@/lib/line-edit";
import { merchantChecks } from "@/lib/meta-confirmation";
import { copyOf, savedBrief, textAt, withText } from "@/lib/photo-review";
import { rulesOf, type SavedCampaign, type SavedVersion } from "./brief-rules";
import { changeBriefVersion, getBriefVersion, getCampaign, refreshChosenVersion, type TenantContext } from "./repository";

/**
 * Saves a merchant's own change of one line (Phase 7; the rules are lib/line-edit.ts). The new words are held to the evidence and the Meta
 * rules the ad was written under. The text and the record of the change go to the version in one write, and only over the version it was
 * decided from, so a change made at the same moment elsewhere is never lost.
 */
export type LineEditOutcome =
  | { ok: true; saved: SavedLine }
  | { ok: false; code: "not_found" | LineRefusal | "wording_refused" | "rules_unavailable"; messages: string[] };
const RULES_UNAVAILABLE = "We can no longer read the product details this ad was checked against, so new wording can’t be checked. A new brief can be changed line by line.";

/** How often a change is tried again when something else was saved on the brief at the same moment. */
const ATTEMPTS = 5;

const answer = (campaign: SavedCampaign, version: SavedVersion): LineEditOutcome => {
  const { ad, data } = savedBrief(campaign, version);
  return { ok: true, saved: { copy: copyOf(ad), creative_hooks: ad.hooks, line_edits: data.line_edits ?? null } };
};

export async function saveLineEdit(ctx: TenantContext, campaignId: string, versionId: string, request: LineEditRequest, now: Date): Promise<LineEditOutcome> {
  const campaign = await getCampaign(ctx, campaignId), read = () => getBriefVersion(ctx, campaignId, versionId);
  let written: AppliedLine["change"] | null = null;
  for (let attempt = 0, version = campaign && await read(); attempt < ATTEMPTS; attempt += 1, version = await read()) {
    if (!campaign || !version) return { ok: false, code: "not_found", messages: ["Not found"] };
    const { ad: found, data } = savedBrief(campaign, version);
    // Saved by an earlier click, or by the attempt before this one: the campaign's own copy may still have to follow.
    if (isLineRecorded({ ad: found, data }, request)) {
      await refreshChosenVersion(ctx, campaignId);
      const after = await read();
      if (after && isLineRecorded(savedBrief(campaign, after), request)) return answer(campaign, after);
      continue;
    }
    // Our words are there without the record: a save that was under way put the brief's earlier record back. Decide from the text as it was.
    const ad = written && textAt(found, written.field) === written.after ? withText(found, written.field, written.before) : found;
    const applied = applyLineEdit({ ad, data }, request, { by: ctx.userId, at: now.toISOString() });
    if (!applied.ok) return { ok: false, code: applied.reason, messages: [LINE_REFUSALS[applied.reason]] };
    // What the merchant confirmed about Meta's rules was about the earlier words, so they look again. The answer stands with the change.
    if (!request.confirmed && version.policy_acknowledgement && merchantChecks(data).length) return { ok: false, code: "confirm_first", messages: [LINE_REFUSALS.confirm_first] };
    const { change } = applied.result, rules = await rulesOf(ctx, campaign, version, now);
    if (!rules) return { ok: false, code: "rules_unavailable", messages: [RULES_UNAVAILABLE] };
    const review = reviewEdit(change.field, change.before, change.after, rules);
    if (review.problems.length) return { ok: false, code: "wording_refused", messages: [...new Set(review.problems.map(wordingRefusal))] };
    const { headline, primaryText, description, copywriterNote } = applied.result.ad;
    if (await changeBriefVersion(ctx, version as { id: string; campaign_id: string; xmin: string }, {
      headline, primary_text: primaryText, description, copywriter_note: copywriterNote, brief_data: recordLineEdit(data, applied.result, review.offerValidUntil),
    })) written = change;
    // Written or not, the next round reads what is there: a change counts only once it is seen in the saved brief.
  }
  throw new Error("The brief kept changing while the line was saved.");
}
