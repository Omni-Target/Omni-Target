"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { HelpTip, type TipName } from "@/components/ui/help-tip";
import { Icon, type IconName } from "@/components/ui/icon";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Bone, linkClass } from "@/components/ui/page-parts";
import { useToast } from "@/components/ui/toast";
import { formatAmount } from "@/lib/brief-economics";
import { normalizeMaxTotalBudget } from "@/lib/budget-plan";
import { canRemove, fieldName, MAX_EDITED_TEXT, PHOTO_REFUSALS, type PhotoDecisionRequest, type PhotoQuestion, type Place, type SavedAd } from "@/lib/photo-review";
import { cn } from "@/lib/utils";
import { AdPicture } from "./ad-card";
import { type Audience, testOf, type TestPlan } from "./brief-model";
import type { BriefDesk } from "./use-brief";

/** The parts of a brief that the studio, the saved brief and the full brief share (Claude Design, files 01 and 05). */

/** One part of the column beside the ad: what it is about, and what there is to say. */
export function Part({ title, tip, children, className, ...props }: { title: string; tip?: TipName; children: React.ReactNode; className?: string } & React.HTMLAttributes<HTMLElement>) {
  return (
    <section className={cn("flex flex-col gap-3 border-t border-hair py-5 first:border-t-0 first:pt-0 xl:first:border-t xl:first:pt-5", className)} {...props}>
      <div className="flex items-center gap-1"><h2 className="type-hs @min-[100rem]/page:text-[1.125rem] @min-[100rem]/page:leading-6">{title}</h2>{tip && <HelpTip term={tip} />}</div>
      {children}
    </section>
  );
}

/** Something the ad may use, uses, or leaves out. */
export function Fact({ look, title, children }: { look: "rest" | "used" | "missing"; title: React.ReactNode; children?: React.ReactNode }) {
  const missing = look === "missing";
  return (
    <li className={cn("flex gap-2.5 rounded-xl", missing ? "border border-dashed border-line px-3 py-2.5" : "py-1.5")}>
      <Icon name={missing ? "circle-dashed" : look === "used" ? "check" : "package"} size={18} className={cn("mt-px shrink-0", look === "used" ? "text-lagoon-600" : "text-steel")} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5"><p className={cn("type-tm", missing && "text-slate")}>{title}</p>{children && <div className="type-bs text-slate">{children}</div>}</div>
    </li>
  );
}

export function Segment<T extends string | number>({ label, options, value, onChange, disabled }: { label: string; options: ReadonlyArray<{ value: T; label: string }>; value: T; onChange: (value: T) => void; disabled?: boolean }) {
  return (
    <div role="group" aria-label={label} className="flex gap-1 rounded-[0.875rem] border border-hair bg-white p-1">
      {options.map((one) => {
        const on = one.value === value;
        return <button key={one.value} type="button" aria-pressed={on} disabled={disabled} onClick={() => { if (!on) onChange(one.value); }} className={cn("h-11 min-w-0 flex-1 whitespace-nowrap px-2.5 type-ll transition-colors", on ? "rounded-t-lg border-b-4 border-orange bg-orange-50" : "rounded-lg text-slate hover:bg-mist hover:text-ink disabled:hover:bg-transparent")}>{one.label}</button>;
      })}
    </div>
  );
}

const DAYS = [{ value: 7, label: "7 days" }, { value: 14, label: "14 days" }, { value: 30, label: "30 days" }] as const;
const amountOf = (amount: number, currency: string | null) => (currency ? formatAmount(amount, currency) : amount.toLocaleString("en"));
export const testWords = (test: TestPlan): { amount: string; each: string } => test.total !== null
  ? { amount: `At most ${amountOf(test.total, test.currency)}`, each: test.daily !== null ? `${amountOf(test.daily, test.currency)} a day for ${test.days} days` : `over ${test.days} days` }
  : { amount: "No amount yet", each: `The full brief says what we need to suggest one for ${test.days} days.` };

/** How long the test runs and the most it may cost. Both are saved as they are changed, and the server works out the amounts. */
export function TestChoice({ desk, test }: { desk: BriefDesk; test: TestPlan }) {
  const id = React.useId(), [typed, setTyped] = React.useState<string | null>(null), kept = test.most === null ? "" : String(test.most), value = typed ?? kept;
  const amount = value.trim() ? normalizeMaxTotalBudget(value) : null, wrong = value.trim() !== "" && amount === null, locked = desk.version.id === null || desk.saving === "finish", busy = desk.saving === "choice" || desk.figures === "working";
  const keep = () => { if (typed === null || wrong) return; if (amount !== test.most) void desk.change({ most: amount }).then(() => setTyped(null)); else setTyped(null); };
  const words = testWords(test);
  return (
    <div className="flex flex-col gap-3">
      <Segment label="Length of the test" options={DAYS} value={test.days} disabled={locked} onChange={(days) => void desk.change({ days })} />
      <div className="flex items-end gap-3">
        <div className="flex w-40 shrink-0 flex-col gap-1.5">
          <label htmlFor={id} className="type-ts">Most you want to spend</label>
          <div className={cn("flex h-12 items-center gap-1.5 rounded-lg border bg-white px-3.5 focus-within:border-focus focus-within:shadow-focus", wrong ? "border-stop" : "border-line")}>
            {test.currency && <span aria-hidden="true" className="type-bl text-slate">{test.currency}</span>}
            <input id={id} inputMode="decimal" value={value} placeholder="Not set" disabled={locked} aria-invalid={wrong || undefined} aria-describedby={`${id}-note`} onChange={(event) => setTyped(event.target.value)} onBlur={keep} onKeyDown={(event) => { if (event.key === "Enter") keep(); }} className="w-full min-w-0 bg-transparent type-bl outline-none placeholder:text-steel" />
          </div>
        </div>
        <div aria-live="polite" className="min-w-0 pb-1">{busy ? <><span className="sr-only">Working it out</span><Bone className="mb-1.5 h-5 w-24" /><Bone className="h-4 w-20" /></> : <><p className="type-tl">{words.amount}</p>{test.total !== null && <p className="type-bs text-slate">{words.each}</p>}</>}</div>
      </div>
      <p id={`${id}-note`} className={cn("type-bs", wrong ? "text-stop" : "text-slate")}>{wrong ? "Use an amount like 150." : test.total === null && !busy ? words.each : desk.figures === "old" ? "These amounts are from the day the brief was written. We couldn’t work out newer ones just now." : "We never suggest more than this."}</p>
    </div>
  );
}

/** Changes what the test may cost on a brief that is there already, wherever its amounts are shown. */
export function EditTest({ desk, className }: { desk: BriefDesk; className?: string }) {
  const [open, setOpen] = React.useState(false);
  if (desk.version.id === null) return null;
  return <><button type="button" onClick={() => setOpen(true)} className={cn(linkClass, "self-start print:hidden", className)}><Icon name="pencil" size={18} />Change the test</button>{open && <TestDialog desk={desk} onClose={() => setOpen(false)} />}</>;
}
function TestDialog({ desk, onClose }: { desk: BriefDesk; onClose: () => void }) {
  const id = React.useId(), test = testOf(desk.version), [days, setDays] = React.useState<TestPlan["days"]>(test.days), [typed, setTyped] = React.useState(test.most === null ? "" : String(test.most));
  const amount = typed.trim() ? normalizeMaxTotalBudget(typed) : null, wrong = typed.trim() !== "" && amount === null, busy = desk.saving !== null, same = days === test.days && amount === test.most;
  const save = async () => { if (wrong || busy) return; if (same || await desk.change({ ...(days === test.days ? {} : { days }), ...(amount === test.most ? {} : { most: amount }) })) onClose(); };
  return (
    <Dialog open onOpenChange={() => { if (!busy) onClose(); }} title="Change the test" description="We work out the amounts again. The ad’s words stay as they are."
      footer={<><Button variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button><Button isLoading={busy} disabled={wrong} onClick={() => void save()}>Save</Button></>}>
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-2"><p className="type-tm">How long should it run?</p><Segment label="Length of the test" options={DAYS} value={days} disabled={busy} onChange={setDays} /></div>
        <Field label={<>The most you want to spend{test.currency && <span className="text-slate"> in {test.currency}</span>}</>} htmlFor={id} error={wrong ? "Use an amount like 150." : undefined} hint="Leave it empty for no limit of your own."><Input id={id} inputMode="decimal" value={typed} disabled={busy} invalid={wrong} placeholder="Not set" onChange={(event) => setTyped(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void save(); } }} /></Field>
        {desk.failed && <p role="alert" className="flex gap-2 type-bm text-stop"><Icon name="caution" size={18} className="mt-0.5 shrink-0" />{desk.failed}</p>}
      </div>
    </Dialog>
  );
}

/** One thing the ad leaves out. Why is there for whoever wants to know. */
export function LeftOut({ line }: { line: string }) {
  const cut = /^([^]+?[.!?])\s+(\S[^]*)$/.exec(line);
  return cut ? <Fact look="missing" title={cut[1]}><details><summary className="cursor-pointer underline decoration-1 underline-offset-[3px]">Why?</summary><p className="pt-1">{cut[2]}</p></details></Fact> : <Fact look="missing" title={line} />;
}

const Gap = ({ title, children }: { title: string; children: React.ReactNode }) => <div className="flex flex-col gap-px rounded-lg border border-dashed border-line px-2.5 py-1.5"><span className="type-tm text-slate">{title}</span><span className="type-bs text-slate">{children}</span></div>;

/** Who the ad is for, in three short answers. What the brief does not hold is said, never filled in. */
export function AudienceRows({ who, most = 6 }: { who: Audience; most?: number }) {
  const row = (label: string, value: React.ReactNode) => <div className="flex flex-col gap-0.5"><dt className="type-bs text-slate">{label}</dt><dd className="type-tm @min-[100rem]/page:text-[0.9375rem]">{value}</dd></div>;
  const more = who.interests.length - most;
  return (
    <dl className="flex flex-col gap-3">
      {row("Age", who.age ? `${who.age}${who.gender && who.gender !== "all genders" ? `, ${who.gender}` : ""}` : <Gap title="Not known">This brief doesn’t say</Gap>)}
      {row("Place", who.places ? who.places.names : <Gap title="Not known">{who.noPlaces}</Gap>)}
      {row("Interests", who.interests.length ? `${who.interests.slice(0, most).join(", ")}${more > 0 ? ` and ${more} more` : ""}` : <Gap title="Not available">{who.noInterests}</Gap>)}
    </dl>
  );
}
export const audienceLine = (who: Audience): string => [who.age ? `Age ${who.age}` : null, who.places?.names ?? null, who.interests.length ? `${who.interests.length} ${who.interests.length === 1 ? "interest" : "interests"}` : null].filter(Boolean).join(", ") || "Not known yet";

/** The words on the ad's button. Only those this product qualified for are offered. */
export function ButtonWords({ value, options, busy, onChange, className }: { value: string; options: readonly string[]; busy?: boolean; onChange: (value: string) => void; className?: string }) {
  const [open, setOpen] = React.useState(false), root = React.useRef<HTMLDivElement>(null), id = React.useId();
  React.useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") { event.stopPropagation(); setOpen(false); root.current?.querySelector("button")?.focus(); } };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key, true);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", key, true); };
  }, [open]);
  const face = "flex h-10 shrink-0 items-center gap-1 rounded-lg bg-rest type-ll";
  if (!value) return null;
  if (options.length < 2) return <span className={cn(face, "px-3.5", className)}>{value}</span>;
  return (
    <div ref={root} className={cn("relative shrink-0", className)}>
      <button type="button" aria-expanded={open} aria-controls={id} aria-label={`Words on the button: ${value}. Change`} disabled={busy} onClick={() => setOpen(!open)} className={cn(face, "pl-3 pr-2 transition-colors hover:bg-fog")}>{value}<Icon name="chevron-down" size={15} /></button>
      {open && (
        <div id={id} role="group" aria-label="Words on the button" className="absolute bottom-full right-0 z-30 mb-2 flex w-72 max-w-[80vw] flex-col gap-1 rounded-[1.25rem] bg-white px-3 pb-3 pt-4.5 shadow-high">
          <div className="px-3 pb-2"><p className="type-hs">Words on the button</p><p className="type-bs text-slate">These suit this product, going by your shop and your discounts.</p></div>
          {options.map((one) => {
            const on = one === value;
            return <button key={one} type="button" aria-pressed={on} onClick={() => { setOpen(false); root.current?.querySelector("button")?.focus(); if (!on) onChange(one); }} className={cn("flex h-12 items-center gap-2.5 rounded-xl px-3 text-left transition-colors", on ? "bg-orange-50 type-ll" : "type-tm hover:bg-mist")}><span className="flex-1">{one}</span>{on && <Icon name="check" size={18} />}</button>;
          })}
        </div>
      )}
    </div>
  );
}

/** Copies, and says so on the button itself. */
export function CopyButton({ text, icon = "copy", children, done = "Copied", ...props }: { text: () => string; icon?: IconName; done?: string } & Omit<React.ComponentProps<typeof Button>, "onClick">) {
  const [copied, setCopied] = React.useState(false), { toast } = useToast(), timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  React.useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text()); } catch { toast({ title: "Your browser didn’t let us copy that", description: "Select the text and copy it yourself.", variant: "danger" }); return; }
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1_800);
  };
  return <Button {...props} onClick={() => void copy()}><Icon name={copied ? "check" : icon} size={18} />{props.size === "icon" ? <span className="sr-only">{copied ? done : children}</span> : <span aria-live="polite">{copied ? done : children}</span>}</Button>;
}

const placeKey = (place: Place) => `${place.field}|${place.text}`;
const lineName = (field: string) => fieldName(field).replace(/ of hook (\d)$/, " of opening $1");

/** A line the photo may contradict, and the merchant's word on it (owner decision D24). Nothing is copied until it is answered. */
export function PhotoQuestions({ desk, open, picture, name }: { desk: BriefDesk; open: readonly PhotoQuestion[]; picture: string | null; name: string }) {
  return (
    <div className="flex flex-col gap-4">
      {picture ? <AdPicture src={picture} name={name} className="max-h-72 w-full rounded-2xl" /> : <p className="type-bm text-slate">We can’t show the photo here. Look at it in your shop before you answer.</p>}
      <p className="type-bm">Your photo may not match {open.length === 1 ? "this line" : "these lines"}. We can’t be certain, so it’s your call.</p>
      {open.map((question) => <OneQuestion key={question.findings.map(({ line, quote, why }) => `${line}|${quote}|${why}`).join("|") + (question.place?.text ?? "")} question={question} ad={desk.version.ad} busy={desk.photo.busy} onDecide={desk.photo.decide} />)}
      <div role="alert">{desk.photo.messages.map((message) => <p key={message} className="flex gap-2 type-bm text-stop"><Icon name="caution" size={18} className="mt-0.5 shrink-0" />{message}</p>)}</div>
    </div>
  );
}

function OneQuestion({ question: { findings, place, choices }, ad, busy, onDecide }: { question: PhotoQuestion; ad: SavedAd; busy: boolean; onDecide: (request: PhotoDecisionRequest) => void }) {
  const id = React.useId(), [picked, setPicked] = React.useState<Place | null>(null), [draft, setDraft] = React.useState<string | null>(null);
  const [finding] = findings, about = place ?? picked, needed = about !== null && !canRemove(ad, about);
  const send = (decision: PhotoDecisionRequest["decision"], text: string | null = null) => onDecide({ finding: { line: finding.line, quote: finding.quote, why: finding.why }, decision, place: about, text });
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5 rounded-xl bg-caution-soft p-3.5">
        {place ? <><p className="type-bs text-slate">In {lineName(place.field)}</p><blockquote className="type-tl">“{place.text}”</blockquote></>
          : <p className="type-bm">{choices.length ? <>We couldn’t tell which sentence this is about. We looked at “{finding.quote}” in {lineName(finding.line)}. Choose the sentence to edit or remove, or keep the ad as it is.</> : <>We looked at “{finding.quote}” in {lineName(finding.line)}, which is no longer in the ad. Look at your ad, then tell us you’re keeping it as it is.</>}</p>}
        {findings.map(({ why }) => why && <p key={why} className="type-bm">What we noticed: {why}</p>)}
      </div>
      {!place && choices.length > 0 && (
        <fieldset disabled={busy} className="flex flex-col gap-1"><legend className="sr-only">Which sentence is it?</legend>
          {choices.map((choice) => { const on = picked !== null && placeKey(picked) === placeKey(choice); return (
            <label key={placeKey(choice)} className={cn("flex cursor-pointer items-start gap-3 rounded-xl px-3 py-2.5", on ? "bg-orange-50" : "hover:bg-mist")}>
              <input type="radio" name={id} checked={on} onChange={() => { setPicked(choice); setDraft(null); }} className="mt-0.5 size-5 shrink-0 accent-ink" /><span className="type-bm">{choice.text}{choices.some((one) => one.field !== choice.field) && <span className="text-slate"> ({lineName(choice.field)})</span>}</span>
            </label>
          ); })}
        </fieldset>
      )}
      {draft !== null && about ? (
        <div className="flex flex-col gap-2">
          <label htmlFor={`${id}-text`} className="type-ts">Your new text</label>
          <textarea id={`${id}-text`} value={draft} maxLength={MAX_EDITED_TEXT} disabled={busy} autoFocus rows={4} onChange={(event) => setDraft(event.target.value)} className="w-full resize-y rounded-lg border border-line bg-white px-3 py-2.5 type-at outline-none focus-visible:shadow-focus" />
          <Button isLoading={busy} disabled={!draft.trim()} onClick={() => send("edit", draft)}>Use my words</Button>
          <Button variant="secondary" disabled={busy} onClick={() => setDraft(null)}>Cancel</Button>
          <p className="type-bs text-slate">We check your words with the same rules as the rest of the ad.</p>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <Button isLoading={busy} onClick={() => send("keep")}>{about ? "Keep this text" : "Keep the ad as it is"}</Button>
          {about && <div className="flex flex-col gap-2"><Button variant="secondary" disabled={busy} onClick={() => setDraft(about.text)}><Icon name="pencil" size={18} />Edit</Button><Button variant="danger-soft" disabled={busy || needed} onClick={() => send("remove")}><Icon name="x" size={18} />Remove this text</Button></div>}
          {needed && <p className="type-bs text-slate">{PHOTO_REFUSALS.needs_text}</p>}
        </div>
      )}
    </div>
  );
}

/** The points of Meta's rules that no computer checked, and the merchant's word that they looked. */
export function ConditionList({ desk, points, waiting }: { desk: BriefDesk; points: readonly string[]; waiting?: boolean }) {
  const { confirmed } = desk.version;
  return (
    <div className="flex flex-col gap-3">
      <p className="type-bm">{confirmed ? "You told us you checked these. It’s your own check, not Meta’s approval." : "We can’t check these for you. Look at the words, the openings and your picture."}</p>
      <ul className="flex flex-col gap-2">{points.map((point) => <li key={point} className="flex gap-2.5 rounded-xl bg-caution-soft px-3 py-2.5 type-bm"><Icon name={confirmed ? "check" : "eye"} size={18} className={cn("mt-0.5 shrink-0", confirmed ? "text-pass" : "text-caution")} />{point}</li>)}</ul>
      {!confirmed && <><Button isLoading={desk.conditions.busy} disabled={waiting} onClick={desk.conditions.confirm}>I’ve checked these points</Button>{waiting && <p className="type-bs text-slate">First answer the question about your photo.</p>}</>}
      {desk.conditions.error && <p role="alert" className="type-bm text-stop">{desk.conditions.error}</p>}
    </div>
  );
}

export interface Evidence { claim: string; source_label: string }
/** The claims in the ad that rest on something the shop says, with where it says so. */
export function evidenceOf(data: Record<string, unknown>): Evidence[] {
  const mapping = (data.evidence as { mapping?: unknown } | undefined)?.mapping, seen = new Set<string>();
  return (Array.isArray(mapping) ? mapping : []).filter((one): one is Evidence => {
    if (!one || typeof one.claim !== "string" || typeof one.source_label !== "string" || seen.has(one.claim.toLowerCase())) return false;
    seen.add(one.claim.toLowerCase());
    return true;
  });
}

/** Opens the rest of a short list. */
export function Rest({ label, children }: { label: string; children: React.ReactNode }) {
  return <details className="group"><summary className="flex min-h-11 w-max cursor-pointer list-none items-center gap-1.5 type-ll underline decoration-1 underline-offset-[3px] [&::-webkit-details-marker]:hidden"><Icon name="chevron-right" size={18} className="transition-transform group-open:rotate-90 motion-reduce:transition-none" /><span>{label}</span></summary>{children}</details>;
}
