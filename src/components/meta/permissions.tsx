"use client";

import * as React from "react";
import { MetaCheckError } from "@/components/campaigns/use-meta-check";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { type PermissionNote, usePermissionNotes } from "@/hooks/usePermissionNotes";
import type { MetaEligibility, MetaPermission } from "@/lib/meta-eligibility";
import type { OwnerAuthorisation } from "@/modules/policy/owner";

const HOLDER: Record<string, [label: string, example: string]> = {
  advertiser_entity: ["Which business holds it?", "The business name on the document"], meta_business: ["Which Meta business holds it?", "Its name or ID in Meta Business Settings"], meta_ad_account: ["Which ad account holds it?", "Its name or ID in Meta Ads Manager"],
};
const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const keyOf = (one: { requirement_type: string; holder_type: string }) => `${one.requirement_type}|${one.holder_type}`;

/** Note a permission you hold (Claude Design, file 04 R12 and R30): what is on record for this product's requirements, and a way to add to it. */
export function Permissions({ check, productId }: { check: MetaEligibility; productId: string }) {
  const { permissions } = check, desk = usePermissionNotes(permissions.length > 0);
  const [adding, setAdding] = React.useState(false), [asking, setAsking] = React.useState<OwnerAuthorisation | null>(null);
  if (!permissions.length) return null;
  const now = new Set(permissions.map(keyOf)), mine = desk.notes.filter((note) => now.has(keyOf(note)) && (note.holder_type !== "product" || note.holder_reference === productId));
  return (
    <section aria-label="Permissions you hold" className="flex flex-col gap-3">
      {mine.map((note) => (
        <div key={note.id} className="flex items-center gap-4 rounded-2xl bg-white px-4.5 py-4 max-md:border max-md:border-hair">
          <Icon name="key" size={24} className="text-lagoon-600" />
          <div className="min-w-0 flex-1"><p className="type-tl">{permissions.find((one) => keyOf(one) === keyOf(note))?.text.replace(/\.$/, "")}</p><p className="type-bm text-slate">Reference {note.reference}. {note.status === "expired" ? <span className="text-caution">It ran out{note.valid_until && ` on ${dayOf(note.valid_until)}`}.</span> : note.valid_until && `Valid until ${dayOf(note.valid_until)}.`}</p></div>
          <Button variant="secondary" onClick={() => setAsking(note)}>Remove</Button>
        </div>
      ))}
      {adding ? <NoteForm check={check} productId={productId} desk={desk} notes={mine} onDone={() => setAdding(false)} /> : <div><Button variant="secondary" onClick={() => { desk.save.reset(); setAdding(true); }}><Icon name="pencil" size={18} />{mine.length ? "Note another one" : "I already have this"}</Button></div>}
      <Dialog open={asking !== null} onOpenChange={() => setAsking(null)} title="Remove this note?" description="It stays on record as withdrawn."
        footer={<><Button variant="ghost" onClick={() => setAsking(null)}>Keep it</Button><Button isLoading={desk.withdraw.isPending} onClick={() => asking && desk.withdraw.mutate(asking, { onSettled: () => setAsking(null) })}>Remove</Button></>} />
      {desk.withdraw.error && <p role="alert" className="type-bm text-stop">{wrongWords(desk.withdraw.error)}</p>}
    </section>
  );
}

/** Filled in only when it can be nobody else. */
const givenBy = ({ issuers }: MetaPermission) => (issuers.length === 1 && issuers[0] === "Meta" ? "Meta" : "");
const wrongWords = (error: Error) => (error instanceof MetaCheckError ? error.message : "We couldn’t reach Omnitarget. Check your connection and try again.");

function NoteForm({ check, productId, desk, notes, onDone }: { check: MetaEligibility; productId: string; desk: ReturnType<typeof usePermissionNotes>; notes: readonly OwnerAuthorisation[]; onDone: () => void }) {
  const id = React.useId(), { permissions } = check, [which, setWhich] = React.useState(0), permission = permissions[which];
  const [form, setForm] = React.useState({ holder: "", issuer: givenBy(permission), reference: "", until: "" }), [tried, setTried] = React.useState(false);
  const set = (part: Partial<typeof form>) => setForm((now) => ({ ...now, ...part }));
  const holder = HOLDER[permission.holder_type], [today] = React.useState(() => new Date().toISOString().slice(0, 10));
  const wrong = {
    issuer: form.issuer.trim() ? null : "Say who gave it to you.", holder: !holder || form.holder.trim() ? null : "Say who holds it.", reference: form.reference.trim() ? null : "Add the number or name on the document.",
    until: !form.until ? "Add the last day it is valid." : form.until < today ? "This date has passed. Note the renewed one." : null,
  };
  const shown = tried ? wrong : { issuer: null, holder: null, reference: null, until: null };
  const save = (event: React.FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (Object.values(wrong).some(Boolean) || desk.save.isPending) return;
    const note: PermissionNote = { permission, productId, ...form };
    desk.save.mutate({ note, replaces: notes.find((one) => keyOf(one) === keyOf(permission))?.id ?? null }, { onSuccess: onDone });
  };
  return (
    <form onSubmit={save} noValidate className="flex flex-col gap-4 rounded-3xl bg-white p-5 max-md:border max-md:border-hair md:p-7">
      <div className="flex flex-col gap-1"><h2 className="type-hm">Note a permission you hold</h2><p className="type-bm text-slate">We’ll keep it with your shop. We can’t verify it yet, so it won’t unlock the brief.</p></div>
      {permissions.length > 1 && <Field label="What do you hold?" htmlFor={`${id}-what`}><Select id={`${id}-what`} value={which} onChange={(event) => { const next = Number(event.target.value); setWhich(next); set({ issuer: givenBy(permissions[next]) }); }}>{permissions.map((one, i) => <option key={keyOf(one)} value={i}>{one.text.replace(/\.$/, "")}</option>)}</Select></Field>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Who gave it to you?" htmlFor={`${id}-issuer`} error={shown.issuer}><Input id={`${id}-issuer`} maxLength={200} value={form.issuer} invalid={Boolean(shown.issuer)} placeholder={permission.issuers.join(" or ")} onChange={(event) => set({ issuer: event.target.value })} /></Field>
        <Field label="Valid until" htmlFor={`${id}-until`} error={shown.until}><Input id={`${id}-until`} type="date" min={today} value={form.until} invalid={Boolean(shown.until)} onChange={(event) => set({ until: event.target.value })} /></Field>
        {holder && <Field label={holder[0]} htmlFor={`${id}-holder`} error={shown.holder}><Input id={`${id}-holder`} maxLength={500} value={form.holder} invalid={Boolean(shown.holder)} placeholder={holder[1]} onChange={(event) => set({ holder: event.target.value })} /></Field>}
        <Field label="Reference" htmlFor={`${id}-reference`} error={shown.reference}><Input id={`${id}-reference`} maxLength={500} value={form.reference} invalid={Boolean(shown.reference)} placeholder="The number on the document" onChange={(event) => set({ reference: event.target.value })} /></Field>
      </div>
      {desk.save.error && <p role="alert" className="type-bm text-stop">{wrongWords(desk.save.error)}</p>}
      <div className="flex flex-wrap gap-2.5"><Button type="submit" size="lg" isLoading={desk.save.isPending}>Save the note</Button><Button type="button" size="lg" variant="ghost" disabled={desk.save.isPending} onClick={onDone}>Cancel</Button></div>
    </form>
  );
}
