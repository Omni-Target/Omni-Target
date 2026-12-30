"use client";

import * as React from "react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { useToast } from "@/components/ui/toast";
import { useRefreshShop } from "@/hooks/useStoreData";

/** Reads the shop in Shopify again. What is on the page stays until the new numbers are here. */
export function Refresh({ big, busy = false, variant = "secondary", children = "Refresh" }: { big?: boolean; busy?: boolean; variant?: ButtonProps["variant"]; children?: React.ReactNode }) {
  const read = useRefreshShop();
  const { toast } = useToast();
  const [asking, setAsking] = React.useState(false);
  const refresh = () => {
    setAsking(true);
    read().then((done) => { if (!done) toast({ title: "Your shop is still being read", description: "The new numbers will show up here by themselves." }); })
      .catch(() => toast({ variant: "danger", title: "We couldn’t refresh your numbers", description: "The ones you see are still the last we worked out. Please try again in a minute." })).finally(() => setAsking(false));
  };
  const going = asking || busy;
  return <Button variant={variant} size={big ? "lg" : "md"} disabled={going} onClick={refresh}><Icon name="refresh" size={big ? 20 : 18} className={going ? "animate-spin motion-reduce:animate-none" : undefined} />{going ? "Refreshing" : children}</Button>;
}
