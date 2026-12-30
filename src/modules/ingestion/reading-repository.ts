import "server-only";
import { supabaseAdmin } from "@/platform/supabase";
import { shopReading, type AccessRecord, type ImportRecord, type ShopReading } from "./reading";

/** The records that say what was read of a shop (Phase 7). Reads only; what they mean is decided in reading.ts. */
const RECENT_IMPORTS = 50;
const IMPORT_COLUMNS = "id, status, requested_at, heartbeat_at, finished_at, domains, read:coverage->domains, confirmed:coverage->confirmed, customer_facts:coverage->customer_facts";

export interface ReadingRecords {
  shopId: string;
  imports: ImportRecord[];
  access: AccessRecord;
  contextSyncedAt: string | null;
}

const toRecord = (row: Record<string, unknown>): ImportRecord => ({
  id: String(row.id), status: String(row.status), requestedAt: String(row.requested_at), heartbeatAt: (row.heartbeat_at as string | null) ?? null,
  finishedAt: (row.finished_at as string | null) ?? null, scope: (row.domains as string[] | null)?.length ? (row.domains as string[]) : null,
  coverage: { domains: row.read ?? undefined, confirmed: row.confirmed ?? undefined, customer_facts: row.customer_facts ?? undefined } as ImportRecord["coverage"],
});

export async function shopImportRecords(shopId: string): Promise<ImportRecord[]> {
  const { data, error } = await supabaseAdmin.from("shop_imports").select(IMPORT_COLUMNS).eq("shop_id", shopId)
    .order("requested_at", { ascending: false }).limit(RECENT_IMPORTS);
  if (error) throw new Error(`shop_imports read failed: ${error.message}`);
  return (data as unknown as Record<string, unknown>[] ?? []).map(toRecord);
}

/**
 * Whether the shop's orders are all in, for whoever counts them in the mirror itself: while they are still being read, a count of
 * them is not a small number but an unknown one.
 */
export async function ordersRead(shopKey: number): Promise<boolean> {
  const { data, error } = await supabaseAdmin.from("shop_imports").select(`${IMPORT_COLUMNS}, shops!inner(shop_key)`).eq("shops.shop_key", shopKey)
    .order("requested_at", { ascending: false }).limit(RECENT_IMPORTS);
  if (error) throw new Error(`shop_imports read failed: ${error.message}`);
  return shopReading((data as unknown as Record<string, unknown>[] ?? []).map(toRecord), null, null, Date.now()).blocks.orders === "done";
}

export async function shopAccessRecord(shopKey: number): Promise<AccessRecord> {
  const { data, error } = await supabaseAdmin.from("shop_access").select("domains").eq("shop_key", shopKey).maybeSingle();
  if (error) throw new Error(`shop_access read failed: ${error.message}`);
  return (data?.domains as AccessRecord | undefined) ?? null;
}

/** Null for a shop the mirror has never held. */
export async function readingRecords(shopKey: number): Promise<ReadingRecords | null> {
  const { data: shop, error } = await supabaseAdmin.from("shops").select("id").eq("shop_key", shopKey).maybeSingle();
  if (error) throw new Error(`shops read failed: ${error.message}`);
  if (!shop) return null;
  const [imports, access, context] = await Promise.all([
    shopImportRecords(String(shop.id)), shopAccessRecord(shopKey), supabaseAdmin.from("shop_context").select("synced_at").eq("shop_key", shopKey).maybeSingle(),
  ]);
  if (context.error) throw new Error(`shop_context read failed: ${context.error.message}`);
  return { shopId: String(shop.id), imports, access, contextSyncedAt: context.data ? String(context.data.synced_at) : null };
}

export const readingOf = ({ imports, access, contextSyncedAt }: Omit<ReadingRecords, "shopId">, now: number = Date.now()): ShopReading => shopReading(imports, access, contextSyncedAt, now);

/** Whether the app was removed from the shop after this moment: nothing that happened from then on was recorded. */
export async function removedSince(shopId: string, since: string): Promise<boolean> {
  const { data: binding, error } = await supabaseAdmin.from("shop_bindings").select("workspace_id").eq("shop_id", shopId).is("released_at", null).maybeSingle();
  if (error) throw new Error(`shop_bindings read failed: ${error.message}`);
  if (!binding) return true;
  const { data: workspace, error: workspaceError } = await supabaseAdmin.from("workspaces").select("uninstalled_at").eq("id", binding.workspace_id).maybeSingle();
  if (workspaceError) throw new Error(`workspaces read failed: ${workspaceError.message}`);
  const at = workspace?.uninstalled_at as string | null | undefined;
  return at ? Date.parse(at) > Date.parse(since) : false;
}
