"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { BRAND_TONES, MAX_AVOIDED_WORDS, parseBrandVoice, type BrandVoice } from "@/modules/creative/brand-voice";

/**
 * The workspace's brand voice (Phase 6, task 9): whether ads use em-dashes, words they never use, and the tone for a brief
 * that leaves it open. Saved through PUT /api/workspaces/brand-voice, which checks everything again.
 */
export function BrandVoiceSettings({ initial }: { initial: BrandVoice }) {
  const id = useId();
  const [emDashesAllowed, setEmDashesAllowed] = useState(initial.emDashesAllowed);
  const [words, setWords] = useState(initial.avoidedWords.join("\n"));
  const [tone, setTone] = useState<string>(initial.defaultTone ?? "");
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ failed: boolean; message: string } | null>(null);

  const save = async () => {
    const parsed = parseBrandVoice({ emDashesAllowed, avoidedWords: words.split(/[\n,]/), defaultTone: tone || null });
    if (!parsed.ok) return setResult({ failed: true, message: parsed.error });
    setSaving(true);
    setResult(null);
    try {
      const response = await fetch("/api/workspaces/brand-voice", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(parsed.voice) });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) return setResult({ failed: true, message: body.error ?? "Your brand voice could not be saved. Please retry." });
      setWords(parsed.voice.avoidedWords.join("\n"));
      setResult({ failed: false, message: "Saved. New briefs follow these settings." });
    } catch {
      setResult({ failed: true, message: "Your brand voice could not be saved. Please retry." });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="space-y-5" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <div className="space-y-1.5">
        <label htmlFor={`${id}-tone`} className="text-sm font-medium text-foreground">Default tone</label>
        <Select id={`${id}-tone`} value={tone} disabled={saving} aria-describedby={`${id}-tone-hint`} onChange={(event) => setTone(event.target.value)}>
          <option value="">Let AI decide</option>
          {Object.keys(BRAND_TONES).map((name) => <option key={name} value={name}>{name}</option>)}
        </Select>
        <p id={`${id}-tone-hint`} className="text-xs text-muted-foreground">Used when a brief&apos;s own tone is left on &ldquo;Let AI decide&rdquo;.</p>
      </div>
      <div className="space-y-1.5">
        <label htmlFor={`${id}-words`} className="text-sm font-medium text-foreground">Words to avoid</label>
        <Textarea id={`${id}-words`} value={words} disabled={saving} invalid={result?.failed} aria-describedby={`${id}-words-hint ${id}-result`} onChange={(event) => setWords(event.target.value)} />
        <p id={`${id}-words-hint`} className="text-xs text-muted-foreground">One word or phrase on each line, up to {MAX_AVOIDED_WORDS}. Your product and brand names are always written as they are.</p>
      </div>
      <label className="flex items-start gap-2.5 text-sm text-foreground">
        <input type="checkbox" className="mt-0.5 size-4" checked={emDashesAllowed} disabled={saving} onChange={(event) => setEmDashesAllowed(event.target.checked)} />
        Allow em-dashes (&mdash;) in ad text
      </label>
      <p id={`${id}-result`} role={result?.failed ? "alert" : "status"} className={result?.failed ? "text-sm text-red-600" : "text-sm text-muted-foreground"}>{result?.message}</p>
      <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save brand voice"}</Button>
    </form>
  );
}
