import "server-only";
import { supabaseAdmin } from "@/platform/supabase";
import { parseStoredPackage, type EvidenceSource } from "./build";
import type { EvidencePackage } from "./types";

/**
 * The mirror rows a brief's package is built from (migration 0066): the product with this Shopify ID, inside the
 * actor's own active workspace and the shop bound to it. Null when there is no such product there: an unknown product
 * and another workspace's product look the same.
 */
export async function loadEvidenceSource(workspaceId: string, userId: string, productId: number): Promise<EvidenceSource | null> {
  const { data, error } = await supabaseAdmin.rpc("brief_evidence_source", { p_workspace: workspaceId, p_actor: userId, p_product: productId });
  if (error) throw new Error(`brief_evidence_source failed: ${error.message}`);
  return (data as EvidenceSource | null) ?? null;
}

/**
 * Store a captured package (migration 0070, store_evidence_package): the same scope as brief_evidence_source, and the
 * package's own workspace, shop and product must be those. Null when there is no such product there. The same package
 * stored again changes nothing (created: false). Only capture.ts calls it.
 */
export async function storeEvidencePackage(
  workspaceId: string, userId: string, productId: number, sealed: { sha256: string; canonical: string },
): Promise<{ sha256: string; created: boolean } | null> {
  const { data, error } = await supabaseAdmin.rpc("store_evidence_package", {
    p_workspace: workspaceId, p_actor: userId, p_product: productId, p_package: { sha256: sealed.sha256, canonical: sealed.canonical },
  });
  if (error) throw new Error(`store_evidence_package failed: ${error.message}`);
  if (data === null || data === undefined) return null;
  const row = data as { sha256?: unknown; created?: unknown };
  if (typeof row.sha256 !== "string" || typeof row.created !== "boolean") throw new Error("store_evidence_package returned an unexpected result");
  return { sha256: row.sha256, created: row.created };
}

/** A stored package, read back from its canonical text. Null when there is none (a legacy brief, or erased). */
export async function loadStoredEvidencePackage(sha256: string): Promise<EvidencePackage | null> {
  const { data, error } = await supabaseAdmin.from("brief_evidence_packages").select("canonical").eq("sha256", sha256).maybeSingle();
  if (error) throw new Error(`brief_evidence_packages read failed: ${error.message}`);
  return data ? parseStoredPackage(data.canonical as string) : null;
}
