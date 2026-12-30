"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useAuth, useClerk } from "@clerk/nextjs";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { readTicketParams } from "@/lib/observability/redact-url";
import { safeInternalPath } from "@/lib/safe-redirect";
import { OneThing, PlainPage } from "./one-thing";

/** After this long without an answer the merchant is told, and may go on by hand. */
const SLOW_AFTER_MS = 5_000;

export function Finishing() {
  return <PlainPage><OneThing role="status" icon="store" tone="lagoon" title="Finishing the connection">Shopify said yes, so we’re setting up your shop now.</OneThing></PlainPage>;
}

/**
 * The ticket arrives in the URL fragment (fix 8.1), which is never sent to a server or written to a request log. It is read once and
 * then removed from the address bar so it does not linger in history.
 */
function useTicket() {
  const search = useSearchParams();
  const [ticket] = React.useState(() => {
    if (typeof window === "undefined") return { token: null, destination: null };
    const read = readTicketParams(window.location.hash, window.location.search);
    if (window.location.hash || search.get("token")) window.history.replaceState(null, "", window.location.pathname);
    return read;
  });
  return ticket;
}

export function BackFromShopify() {
  const { token, destination: asked } = useTicket();
  // SEC-03: a value from the address is only followed when the allow-list knows it (no javascript:, no other site).
  const destination = safeInternalPath(asked);
  const { isSignedIn } = useAuth();
  const clerk = useClerk();
  const [failed, setFailed] = React.useState(!token);
  const [slow, setSlow] = React.useState(false);
  const tried = React.useRef(false);

  React.useEffect(() => {
    if (isSignedIn) { window.location.href = destination; return; }
    if (tried.current || !token) return;
    tried.current = true;
    const signIn = async () => {
      try {
        if (!clerk.client) throw new Error("Clerk is not ready");
        const result = await clerk.client.signIn.create({ strategy: "ticket", ticket: token });
        if (result.status !== "complete" || !result.createdSessionId) { console.warn("Clerk ticket status:", result.status); setFailed(true); return; }
        await clerk.setActive({ session: result.createdSessionId });
        window.location.href = destination;
      } catch (error) {
        console.error("Signing in after Shopify failed:", error);
        setFailed(true);
      }
    };
    void signIn();
  }, [isSignedIn, token, destination, clerk]);

  React.useEffect(() => { const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS); return () => clearTimeout(timer); }, [slow]);

  const logIn = <Button asChild><Link href={`/login?next=${encodeURIComponent(destination)}`}>Log in</Link></Button>;
  // The shop itself is connected by now: only signing in did not work, so that is what the page asks for.
  if (failed && !isSignedIn) return <PlainPage><OneThing role="alert" icon="user" title="Please log in once more" actions={logIn}>Shopify said yes, but we couldn’t log you in by ourselves.</OneThing></PlainPage>;
  if (slow) return (
    <PlainPage>
      <OneThing role="status" icon="clock" title="This takes longer than usual" actions={<>{logIn}<Button variant="secondary" onClick={() => setSlow(false)}><Icon name="clock" size={18} />Keep waiting</Button></>}>You can wait, or log in and carry on. If the connection finishes in the meantime, we’ll show it.</OneThing>
    </PlainPage>
  );
  return <Finishing />;
}
