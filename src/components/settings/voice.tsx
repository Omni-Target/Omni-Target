"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Notice, Pane } from "@/components/ui/page-parts";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toast";
import { BRAND_TONES, type BrandTone, type BrandVoice, MAX_AVOIDED_WORDS, parseBrandVoice } from "@/modules/creative/brand-voice";
import { PartTitle, useDraft } from "./parts";

/** How the shop's ads sound (Phase 6, task 9; Claude Design, file 07 S10). PUT /api/workspaces/brand-voice checks everything again. */
const SOUNDS: Record<BrandTone, string> = {
  "Bold & Direct": "Light it. Sit down. The day is done.",
  "Warm & Conversational": "Light it, put the kettle on, stay a while.",
  "Minimal & Editorial": "Fig. Cedar. A clear glass.",
  "Premium & Aspirational": "An evening, made slowly and with care.",
};
interface Draft { tone: string; words: string; dashes: boolean }
const draftOf = (voice: BrandVoice): Draft => ({ tone: voice.defaultTone ?? "", words: voice.avoidedWords.join("\n"), dashes: voice.emDashesAllowed });

export function VoicePart({ initial }: { initial: BrandVoice }) {
  const id = React.useId(), router = useRouter(), { toast } = useToast(), [saved, setSaved] = React.useState(() => draftOf(initial)), [draft, put, settle] = useDraft<Draft>("voice", () => draftOf(initial));
  const [saving, setSaving] = React.useState(false), [failed, setFailed] = React.useState<{ words: boolean; text: string } | null>(null);
  const words = [...new Set(draft.words.split(/[\n,]/).map((word) => word.trim()).filter(Boolean))], sound = Object.hasOwn(SOUNDS, draft.tone) ? SOUNDS[draft.tone as BrandTone] : null;
  const change = (part: Partial<Draft>) => { setFailed(null); put({ ...draft, ...part }); };
  const save = async () => {
    if (saving) return;
    const parsed = parseBrandVoice({ emDashesAllowed: draft.dashes, avoidedWords: draft.words.split(/[\n,]/), defaultTone: draft.tone || null });
    if (!parsed.ok) { setFailed({ words: true, text: parsed.error }); return; }
    setSaving(true);
    setFailed(null);
    try {
      const response = await fetch("/api/workspaces/brand-voice", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(parsed.voice) });
      if (!response.ok) { setFailed({ words: false, text: response.status === 429 ? "You’ve saved many times in a row. Wait a few minutes and try again." : "The problem is on our side. Try again in a moment." }); return; }
      setSaved(draftOf(parsed.voice));
      settle(draftOf(parsed.voice));
      router.refresh();
      toast({ variant: "success", title: "That’s saved. Your next brief will sound like this." });
    } catch { setFailed({ words: false, text: "Check your connection and try again." }); } finally { setSaving(false); }
  };
  return (
    <div className="flex flex-col gap-7">
      <PartTitle title="Brand voice" lead="We’ll start every new brief with this voice. You can still pick another one for a single ad." />
      <div className="grid gap-8 @4xl/page:grid-cols-[minmax(0,1fr)_21.25rem] @4xl/page:items-start @4xl/page:gap-9 @wide/page:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] @wide/page:gap-12">
        <form noValidate className="flex min-w-0 flex-col gap-5" onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <div className="flex flex-col gap-1.5"><label htmlFor={`${id}-tone`} className="type-tm">Default tone</label>
            <Select id={`${id}-tone`} value={draft.tone} disabled={saving} onChange={(event) => change({ tone: event.target.value })}><option value="">Let AI decide</option>{Object.keys(BRAND_TONES).map((name) => <option key={name} value={name}>{name}</option>)}</Select></div>
          <div className="flex flex-col gap-1.5"><label htmlFor={`${id}-words`} className="type-tm">Words to avoid</label>
            <Textarea id={`${id}-words`} rows={6} value={draft.words} disabled={saving} invalid={failed?.words} aria-describedby={`${id}-under`} onChange={(event) => change({ words: event.target.value })} />
            <p id={`${id}-under`} role={failed?.words ? "alert" : undefined} className={failed?.words ? "type-bs text-stop" : "type-bs text-slate"}>{failed?.words ? failed.text : `Put one on each line, up to ${MAX_AVOIDED_WORDS}. We always write your product and brand names the way you do.`}</p></div>
          <label className="flex min-h-11 w-max cursor-pointer items-center gap-3.5 type-bl"><input type="checkbox" checked={draft.dashes} disabled={saving} onChange={(event) => change({ dashes: event.target.checked })} className="size-6 accent-ink" />Allow long dashes in the text</label>
          {failed && !failed.words && <Notice tone="stop" icon="caution" role="alert" title="We couldn’t save your brand voice">What you wrote is still here. {failed.text}</Notice>}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4"><Button type="submit" size="lg" isLoading={saving}>Save brand voice</Button>{JSON.stringify(draft) !== JSON.stringify(saved) && <p className="type-bm text-slate">You have changes that aren’t saved yet.</p>}</div>
        </form>
        <Pane as="aside" className="gap-3.5 bg-orange-50">
          <p className="type-tm text-orange-text">How that sounds</p>
          <p aria-live="polite" className="type-hl text-balance @wide/page:text-[2.25rem] @wide/page:leading-[2.75rem]">{sound ? `“${sound}”` : "We’ll pick the tone that suits each product."}</p>
          {sound && <p className="type-bs text-slate">An example, for a candle</p>}
          {words.length > 0 && <><hr className="border-0 border-t border-orange-100" /><p className="type-bs text-slate">You won’t see</p><ul className="flex flex-wrap gap-1.5">{words.slice(0, 12).map((word) => <li key={word} className="flex h-7 max-w-full items-center rounded-full bg-white px-[11px] type-ls text-slate"><s className="truncate">{word}</s></li>)}{words.length > 12 && <li className="flex h-7 items-center type-bs text-slate">and {words.length - 12} more</li>}</ul></>}
        </Pane>
      </div>
    </div>
  );
}
