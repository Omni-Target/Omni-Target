import "server-only";
import type { StoreData } from "@/lib/store-data";
import { buildEvidencePackage, sealEvidencePackage, type EvidenceSource, type PackageVersionInputs } from "./build";
import { loadEvidenceSource, storeEvidencePackage } from "./repository";
import type { EvidencePackage } from "./types";

/**
 * Evidence capture without a brief (OT-ONEOFF-01, PR B; approval RA-3, A1 prerequisite 1). It stores the package the
 * brief route would build for the product now, so the policy service can assess that named package before any brief:
 * the mirror rows by brief_evidence_source, buildEvidencePackage with no merchant description, sealed with no economics
 * or assessment run, then store_evidence_package (migration 0070). No model call, no credit, no brief.
 *
 * For the merchant flow only, and never for G2. Its callers (the Meta recommendation orchestrator, and the brief gate,
 * which stores the brief's own draft) come here only once the channel's ruleset chain is ready, so nothing is captured
 * before a ruleset is active.
 */

export interface CaptureRequest {
  /** Server-derived: the session's workspace and user. Never a browser-supplied workspace or shop. */
  workspaceId: string;
  userId: string;
  productId: number;
  /** The shop's stored snapshot (modules/insights/read). Used only when it is of the package's shop; otherwise calculated values say unavailable. */
  snapshot: { shopKey: number | null; data: StoreData | null };
  /** The copy prompt and model routing versions in use: recorded as labels, as every package records them. Nothing here calls a model. */
  versions: PackageVersionInputs;
}

export interface CapturedPackage {
  sha256: string;
  /** False when the same package was already stored. */
  created: boolean;
  captured_at: string;
}

export interface CaptureDeps {
  loadEvidenceSource: (workspaceId: string, userId: string, productId: number) => Promise<EvidenceSource | null>;
  storeEvidencePackage: (workspaceId: string, userId: string, productId: number, sealed: { sha256: string; canonical: string }) => Promise<{ sha256: string; created: boolean } | null>;
  now: () => Date;
}

/** Store exactly this draft, sealed with no economics or assessment run (the brief gate). Null as below. */
export async function storeDraftPackage(
  workspaceId: string, userId: string, draft: EvidencePackage, store: CaptureDeps["storeEvidencePackage"] = storeEvidencePackage,
): Promise<{ sha256: string; created: boolean } | null> {
  const sealed = sealEvidencePackage(draft, { economics: null, assessment: null });
  const stored = await store(workspaceId, userId, draft.product.shopify_id, { sha256: sealed.sha256, canonical: sealed.canonical });
  if (stored && stored.sha256 !== sealed.sha256) throw new Error("evidence capture: the package was stored under another hash");
  return stored;
}

const DEFAULT_DEPS: CaptureDeps = { loadEvidenceSource, storeEvidencePackage, now: () => new Date() };

/** Capture and store the product's package. Null when the product is not in the actor's own workspace and shop. */
export async function captureEvidencePackage(request: CaptureRequest, deps: CaptureDeps = DEFAULT_DEPS): Promise<CapturedPackage | null> {
  if (!Number.isSafeInteger(request.productId) || request.productId <= 0) return null;
  const source = await deps.loadEvidenceSource(request.workspaceId, request.userId, request.productId);
  if (!source) return null;
  // As in the brief route: calculated values never mix two shops.
  const snapshot = request.snapshot.shopKey !== null && request.snapshot.shopKey === Number(source.shop.shop_key) ? request.snapshot.data : null;
  const draft = buildEvidencePackage({ source, snapshot, capturedAt: deps.now().toISOString(), merchantDescription: null, versions: request.versions });
  const stored = await storeDraftPackage(request.workspaceId, request.userId, draft, deps.storeEvidencePackage);
  return stored && { sha256: stored.sha256, created: stored.created, captured_at: draft.captured_at };
}
