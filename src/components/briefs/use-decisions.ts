"use client";

import { useState } from "react";
import type { PhotoDecisionRequest, SavedPhotoDecision } from "@/lib/photo-review";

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

/**
 * Confirmations made on this page, by version, on top of what the saved version says. New hooks are text nobody has looked
 * at, so they take the confirmation back, as the database does.
 */
export function useMetaConfirmation() {
  const [here, setHere] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mark = (versionId: string, confirmed: boolean) => setHere((current) => ({ ...current, [versionId]: confirmed }));
  return {
    busy, error,
    isConfirmed: (versionId: string | null, saved: boolean) => (versionId ? here[versionId] : undefined) ?? saved,
    hooksChanged: (versionId: string) => mark(versionId, false),
    confirm: async (campaignId: string, versionId: string) => {
      setBusy(true);
      setError("");
      try {
        const response = await fetch(`/api/campaigns/${campaignId}/acknowledge`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ versionId }),
        });
        if (!response.ok) throw new Error();
        mark(versionId, true);
      } catch {
        setError("Your confirmation could not be saved. Please try again.");
      } finally {
        setBusy(false);
      }
    },
  };
}
