"use client";

import { useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export interface MetaConfirmationProps {
  /** What to look at, in the brief's own recorded words (lib/meta-confirmation.ts). */
  checks: readonly string[];
  confirmed: boolean;
  busy?: boolean;
  error?: string;
  /** The ad has an open question about its photo. An answer can change the text, so that comes first (D24). */
  waiting?: boolean;
  onConfirm: () => void;
}

/** The points of Meta's rules that only a person can check, and the merchant's word that they did (RA-5). Nothing without any. */
export function MetaConfirmation({ checks, confirmed, busy = false, error = "", waiting = false, onConfirm, className }: MetaConfirmationProps & { className?: string }) {
  if (!checks.length) return null;
  return (
    <Alert variant={confirmed ? "neutral" : "warning"} role="note" className={className}
      title={confirmed ? "You checked these points of Meta's rules" : "Check these before you use the ad"}>
      {!confirmed && <p>Our computer check can&apos;t read these points of Meta&apos;s rules. Look at the text, the hooks, and your photo or video.</p>}
      <ul className="my-2 list-disc space-y-1 pl-5">{checks.map((check) => <li key={check}>{check}</li>)}</ul>
      {confirmed
        ? <p>This is your own check, not Meta&apos;s approval. Meta reviews every ad itself.</p>
        : (
          <>
            <Button size="sm" className="mt-1" isLoading={busy} disabled={waiting} onClick={onConfirm}>I&apos;ve checked these points</Button>
            <p className="mt-2 text-xs">{waiting ? "First answer the question about your photo above." : "You can copy or download the brief once you confirm."}</p>
          </>
        )}
      {error && <p role="alert" className="mt-2 font-medium text-danger-700">{error}</p>}
    </Alert>
  );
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
