"use client";

import * as React from "react";
import { SignOutButton, useClerk } from "@clerk/nextjs";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Line, Lines, PartTitle } from "./parts";

export function AccountPart({ email }: { email: string | null }) {
  return (
    <div className="flex flex-col gap-6">
      <PartTitle title="Account" />
      <Lines>
        <Line title="Email" text={email ?? "We couldn’t load your email just now."} />
        <Line title="Sign out" text="On this device."><SignOutButton><Button variant="secondary"><Icon name="log-out" size={18} />Sign out</Button></SignOutButton></Line>
        <Line title="Delete your account" text="This permanently deletes your account and all your briefs, and disconnects your store. It can’t be undone."><DeleteAccount /></Line>
      </Lines>
    </div>
  );
}

export function DeleteAccount() {
  const [open, setOpen] = React.useState(false), [deleting, setDeleting] = React.useState(false), [typed, setTyped] = React.useState(""), [failed, setFailed] = React.useState(false);
  const { signOut } = useClerk(), id = React.useId(), sure = typed.trim().toUpperCase() === "DELETE";
  const close = () => { if (deleting) return; setOpen(false); setTyped(""); setFailed(false); };
  const remove = async () => {
    if (!sure || deleting) return;
    setDeleting(true);
    setFailed(false);
    const gone = await fetch("/api/user/delete-account", { method: "DELETE" }).then((response) => response.ok).catch(() => false);
    if (!gone) { setFailed(true); setDeleting(false); return; }
    // The account no longer exists, so signing out may fail: leave either way.
    await signOut().catch(() => window.location.assign("/login"));
  };
  return (
    <>
      <Button variant="danger-soft" onClick={() => setOpen(true)}><Icon name="trash" size={18} />Delete account</Button>
      <Dialog open={open} onOpenChange={(next) => { if (!next) close(); }} size="lg" hideClose title="Delete your account?" description="We’ll delete your account and all your briefs, and disconnect your shop. This can’t be undone. Your shop on Shopify stays as it is."
        footer={<><Button disabled={deleting} onClick={close}>Keep my account</Button><Button variant="danger" disabled={!sure} isLoading={deleting} onClick={() => void remove()}>Delete everything</Button></>}>
        <form className="flex flex-col gap-1.5" onSubmit={(event) => { event.preventDefault(); void remove(); }}>
          <label htmlFor={id} className="type-tm">Type DELETE to go on</label>
          <Input id={id} value={typed} disabled={deleting} autoComplete="off" autoCapitalize="characters" onChange={(event) => setTyped(event.target.value)} />
          {failed && <p role="alert" className="type-bm text-stop">We couldn’t delete your account. Try again in a moment, and if it keeps happening, write to us.</p>}
        </form>
      </Dialog>
    </>
  );
}
