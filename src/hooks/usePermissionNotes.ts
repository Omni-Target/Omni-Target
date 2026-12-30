"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MetaCheckError } from "@/components/campaigns/use-meta-check";
import type { MetaPermission } from "@/lib/meta-eligibility";
import type { OwnerAuthorisation, OwnerAuthorisations } from "@/modules/policy/owner";

/** The permissions a merchant says they hold (POST /api/policy/authorisations). They are kept with the shop and never unlock a brief. */
const KEY = ["permission-notes"] as const;

async function ask<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, body === undefined ? { cache: "no-store" } : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({})) as { error?: unknown; code?: unknown };
  if (!response.ok) throw new MetaCheckError(response.status < 500 && typeof data.error === "string" ? data.error : "We couldn’t save this just now. Please try again in a minute.", typeof data.code === "string" ? data.code : null);
  return data as T;
}

export interface PermissionNote { permission: MetaPermission; productId: string; holder: string; issuer: string; reference: string; /** The last day it counts, as the date field gives it. */ until: string }

export function usePermissionNotes(enabled: boolean) {
  const client = useQueryClient(), again = () => client.invalidateQueries({ queryKey: KEY });
  const notes = useQuery({ queryKey: KEY, enabled, retry: 1, staleTime: 60_000, queryFn: async () => (await ask<OwnerAuthorisations>("/api/policy/authorisations")).records.filter((record) => record.current && record.state === "attested") });
  const save = useMutation({
    mutationFn: ({ note: { permission, productId, holder, issuer, reference, until }, replaces }: { note: PermissionNote; replaces: string | null }) => ask("/api/policy/authorisations", {
      channel: "meta", supersedes: replaces,
      // An approval of the product itself names the product. Everything else names who holds it.
      record: { requirement_type: permission.requirement_type, holder_type: permission.holder_type, holder_reference: permission.holder_type === "product" ? productId : holder.trim(), issuer: issuer.trim(), reference: reference.trim(), valid_until: new Date(`${until}T23:59:59Z`).toISOString(), state: "attested" },
    }),
    onSuccess: again,
  });
  const withdraw = useMutation({ mutationFn: (note: OwnerAuthorisation) => ask("/api/policy/authorisations/revoke", { id: note.id }), onSuccess: again });
  return { notes: notes.data ?? [], loading: notes.isLoading, save, withdraw };
}
