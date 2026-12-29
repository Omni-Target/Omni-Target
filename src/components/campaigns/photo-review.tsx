"use client";

import { useId, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { canRemove, fieldName, MAX_EDITED_TEXT, PHOTO_REFUSALS, type PhotoDecision, type PhotoDecisionRequest, type PhotoQuestion, type PhotoReview as Review, type Place, type SavedAd, type SavedPhotoDecision } from "@/lib/photo-review";

export interface PhotoReviewProps {
  review: Review;
  /** The ad the questions are about. */
  ad: SavedAd;
  photoUrl: string | null;
  busy?: boolean;
  /** Why the last answer was not saved. */
  messages?: readonly string[];
  onDecide: (request: PhotoDecisionRequest) => void;
}

/** While a question is open the ad is not copied, printed or downloaded; the server refuses the PDF too. */
export const isPhotoLocked = (photoReview: Pick<PhotoReviewProps, "review"> | undefined): boolean => Boolean(photoReview?.review.open.length);

const DECIDED: Readonly<Record<PhotoDecision["decision"], string>> = { keep: "Kept", edit: "Changed", remove: "Removed" };
const placeKey = (place: Place) => `${place.field}|${place.text}`;

/** The text the photo may contradict, and the merchant's word on it (owner decision D24). Nothing without such a finding. */
export function PhotoReview({ review: { open, decisions }, ad, photoUrl, busy = false, messages = [], onDecide, className }: PhotoReviewProps & { className?: string }) {
  if (!open.length) {
    if (!decisions.length) return null;
    return (
      <Alert variant="neutral" role="note" title="You checked this ad against your photo" className={className}>
        <ul className="space-y-1.5">
          {decisions.map((one, index) => (
            <li key={index}>
              {DECIDED[one.decision]}: {one.original ? <>“{one.original}”</> : <>the ad as it is, after the question about “{one.finding.quote}”</>}
              {one.text && <> to “{one.text}”</>}
            </li>
          ))}
        </ul>
      </Alert>
    );
  }
  return (
    <Alert variant="warning" role="region" aria-label="Check this against your photo" title="Check this against your photo" className={className}>
      <p>Your photo may show something different from the text below. Our check isn&apos;t certain, so you decide. Until you answer, this ad can&apos;t be copied, printed or downloaded.</p>
      <div className="mt-4 flex flex-col gap-5 sm:flex-row">
        {photoUrl
          // eslint-disable-next-line @next/next/no-img-element
          ? <img src={photoUrl} alt="The product photo this ad was written from" className="max-h-72 w-full self-start rounded-lg border border-border bg-surface object-contain sm:w-48 sm:shrink-0" />
          : <p className="sm:w-48 sm:shrink-0">The photo cannot be shown here. Look at it in your store before you answer.</p>}
        <ul className="min-w-0 flex-1 space-y-6">
          {open.map((question) => (
            <li key={question.findings.map(({ line, quote, why }) => `${line}|${quote}|${why}`).join("|") + (question.place?.text ?? "")}>
              <Question question={question} ad={ad} busy={busy} onDecide={onDecide} />
            </li>
          ))}
        </ul>
      </div>
      <div role="alert">
        {messages.length > 0 && <ul className="mt-4 space-y-1 font-medium text-danger-700">{messages.map((message) => <li key={message}>{message}</li>)}</ul>}
      </div>
    </Alert>
  );
}

function Question({ question: { findings, place, choices }, ad, busy, onDecide }: { question: PhotoQuestion } & Pick<PhotoReviewProps, "ad" | "busy" | "onDecide">) {
  const id = useId();
  const [picked, setPicked] = useState<Place | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [finding] = findings;
  const about = place ?? picked;
  const needed = about !== null && !canRemove(ad, about);
  const send = (decision: PhotoDecisionRequest["decision"], text: string | null = null) =>
    onDecide({ finding: { line: finding.line, quote: finding.quote, why: finding.why }, decision, place: about, text });

  return (
    <div className="space-y-3">
      {place ? (
        <div>
          <p className="text-xs font-semibold">In {fieldName(place.field)}</p>
          <blockquote className="mt-1 rounded-lg border border-warning-300 bg-surface px-3 py-2 text-sm font-medium text-foreground">{place.text}</blockquote>
        </div>
      ) : (
        <fieldset disabled={busy}>
          <legend>
            {choices.length
              ? <>We could not tell which sentence this is about. The check named “{finding.quote}” in {fieldName(finding.line)}. Choose the sentence to edit or remove, or keep the ad as it is.</>
              : <>The check named “{finding.quote}” in {fieldName(finding.line)}, which is no longer in the ad. Look at your ad, then confirm that you keep it as it is.</>}
          </legend>
          <div className="mt-2 space-y-1.5">
            {choices.map((choice) => (
              <label key={placeKey(choice)} className="flex cursor-pointer items-start gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground">
                <input type="radio" name={id} className="mt-1" checked={picked !== null && placeKey(picked) === placeKey(choice)} onChange={() => { setPicked(choice); setDraft(null); }} />
                <span>{choice.text}{choices.some((one) => one.field !== choice.field) && <span className="text-muted-foreground"> ({fieldName(choice.field)})</span>}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {findings.map(({ why }) => why && <p key={why}><span className="font-semibold">What the check noticed:</span> {why}</p>)}

      {draft !== null && about ? (
        <div className="space-y-2">
          <label htmlFor={`${id}-text`} className="block text-xs font-semibold">Your new text</label>
          <Textarea id={`${id}-text`} className="min-h-20" value={draft} maxLength={MAX_EDITED_TEXT} disabled={busy} onChange={(event) => setDraft(event.target.value)} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" isLoading={busy} onClick={() => send("edit", draft)}>Save new text</Button>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => setDraft(null)}>Cancel</Button>
          </div>
          <p className="text-xs">We check your text with the same rules as the rest of the ad.</p>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => send("keep")}>{about ? "Keep this text" : "Keep the ad as it is"}</Button>
            <Button size="sm" variant="secondary" disabled={busy || !about} onClick={() => setDraft(about!.text)}>Edit</Button>
            <Button size="sm" variant="danger-soft" disabled={busy || !about || needed} onClick={() => send("remove")}>Remove this text</Button>
          </div>
          {needed && <p className="text-xs">{PHOTO_REFUSALS.needs_text}</p>}
        </>
      )}
    </div>
  );
}

/** Sends the merchant's answer. `onSaved` gets the brief as it now stands on the server. */
export function usePhotoDecision(onSaved: (versionId: string, saved: SavedPhotoDecision) => void) {
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<{ versionId: string; messages: string[] } | null>(null);
  return {
    busy,
    messagesFor: (versionId: string | null): readonly string[] => (refused && refused.versionId === versionId ? refused.messages : []),
    decide: async (campaignId: string, versionId: string, request: PhotoDecisionRequest) => {
      setBusy(true);
      setRefused(null);
      const failed = { error: "Your answer could not be saved. Please try again." };
      try {
        const response = await fetch(`/api/campaigns/${campaignId}/photo-review`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ versionId, ...request }),
        });
        const body = (await response.json().catch(() => failed)) as { saved?: SavedPhotoDecision; error?: string; messages?: string[] };
        if (response.ok && body.saved) onSaved(versionId, body.saved);
        else setRefused({ versionId, messages: body.messages?.length ? body.messages : [body.error ?? failed.error] });
      } catch {
        setRefused({ versionId, messages: [failed.error] });
      } finally {
        setBusy(false);
      }
    },
  };
}
