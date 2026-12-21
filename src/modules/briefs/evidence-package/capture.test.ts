import { describe, expect, it } from "vitest";
import type { StoreData } from "@/lib/store-data";
import { buildEvidencePackage, parseStoredPackage, sealEvidencePackage, type EvidenceSource } from "./build";
import { captureEvidencePackage, type CaptureDeps, type CaptureRequest } from "./capture";

/**
 * Evidence capture without a brief (OT-ONEOFF-01, PR B; RA-3): the package the brief route builds, with no merchant
 * description and no economics or assessment run, stored through store_evidence_package (0070). The database function's
 * scope, idempotency and grants are tested against Postgres (supabase/tests/evidence-packages.db.test.mjs).
 */
const WORKSPACE = "8fe41d08-0000-4000-8000-000000000001";
const USER = "user_owner";
const NOW = new Date("2026-12-21T10:00:00.000Z");
const VERSIONS = { copySystemPrompt: "sha256:0123456789abcdef", modelRouting: "routing-test" };
const T = "2026-12-20T00:00:00.000Z";

function source(): EvidenceSource {
  return {
    workspace_id: WORKSPACE,
    shop: { shop_key: 7, shopify_shop_id: "555", myshopify_domain: "synthetic.myshopify.com" },
    product: {
      shopify_id: 1001, title: "Plain cotton crew-neck tee", handle: null, status: "ACTIVE", product_type: null, vendor: "Example Outfitters",
      category: null, category_id: "aa-1-13-8", tags: [], description_excerpt: "A plain tee.", description_truncated: false, is_gift_card: false,
      published_at: null, shopify_created_at: null, shopify_updated_at: T, synced_at: T, fields_version: 1, online_store_url: null,
    },
    variants: [{ shopify_id: 11, title: "Default Title", position: 1, selected_options: [], price: "20.00", compare_at_price: null,
      available_for_sale: true, country_of_origin: null, province_of_origin: null, shopify_updated_at: T, synced_at: T }],
    metafields: [], metaobjects: [], settings: null, context: null, sibling_titles: ["Another synthetic product"],
  };
}

const SNAPSHOT = {
  store: { name: "Synthetic", domain: "synthetic.example", currency: "USD", country: "US", platform: "shopify" },
  orders: { average_order_value: 40, order_count: 10, top_locations: [], acquisition_channels: [], peak_days: [], peak_hours: [] },
  products: [{ id: "1001", name: "Plain cotton crew-neck tee", units_sold: 2, price: 20 }],
  prespend: { active_discounts: [], marketing_history: [], policies: [] },
  generated_at: "2026-12-19T00:00:00Z",
  data_quality: { schema_version: 3 },
} as unknown as StoreData;

function world(over: Partial<{ source: EvidenceSource | null; stored: (sha256: string) => { sha256: string; created: boolean } | null }> = {}) {
  const calls: Array<{ fn: string; args: unknown[] }> = [];
  const deps: CaptureDeps = {
    loadEvidenceSource: async (...args) => (calls.push({ fn: "loadEvidenceSource", args }), "source" in over ? over.source! : source()),
    storeEvidencePackage: async (...args) => (calls.push({ fn: "storeEvidencePackage", args }), over.stored ? over.stored(args[3].sha256) : { sha256: args[3].sha256, created: true }),
    now: () => NOW,
  };
  return { calls, deps };
}

const request = (over: Partial<CaptureRequest> = {}): CaptureRequest => ({
  workspaceId: WORKSPACE, userId: USER, productId: 1001, snapshot: { shopKey: 7, data: SNAPSHOT }, versions: VERSIONS, ...over,
});

describe("evidence capture (OT-ONEOFF-01 PR B; RA-3)", () => {
  it("stores the package the brief route would build now, with no merchant description and no economics or assessment run", async () => {
    const { calls, deps } = world();
    const captured = await captureEvidencePackage(request(), deps);
    const expected = sealEvidencePackage(
      buildEvidencePackage({ source: source(), snapshot: SNAPSHOT, capturedAt: NOW.toISOString(), merchantDescription: null, versions: VERSIONS }),
      { economics: null, assessment: null },
    );
    expect(captured).toEqual({ sha256: expected.sha256, created: true, captured_at: NOW.toISOString() });
    expect(calls.map((c) => c.fn)).toEqual(["loadEvidenceSource", "storeEvidencePackage"]);
    expect(calls[0].args).toEqual([WORKSPACE, USER, 1001]);
    expect(calls[1].args).toEqual([WORKSPACE, USER, 1001, { sha256: expected.sha256, canonical: expected.canonical }]);
    const stored = parseStoredPackage(expected.canonical);
    expect(stored).toMatchObject({ workspace: { id: WORKSPACE }, shop: { shop_key: 7 }, product: { shopify_id: 1001 },
      calculated: { economics: { status: "unavailable", reason: "not_recorded", run_id: null }, assessment: { status: "unavailable", reason: "not_recorded", run_id: null } } });
    expect(stored.versions).toMatchObject({ model_routing: "routing-test", prompt: { copy_system: "sha256:0123456789abcdef" } });
  });

  it("uses the snapshot only when it is of the package's shop: calculated values never mix two shops", async () => {
    const { calls, deps } = world();
    await captureEvidencePackage(request({ snapshot: { shopKey: 8, data: SNAPSHOT } }), deps);
    const withoutSnapshot = sealEvidencePackage(
      buildEvidencePackage({ source: source(), snapshot: null, capturedAt: NOW.toISOString(), merchantDescription: null, versions: VERSIONS }),
      { economics: null, assessment: null },
    );
    expect((calls[1].args[3] as { sha256: string }).sha256).toBe(withoutSnapshot.sha256);
  });

  it("reports an already stored package as not created", async () => {
    const { deps } = world({ stored: (sha256) => ({ sha256, created: false }) });
    expect(await captureEvidencePackage(request(), deps)).toMatchObject({ created: false });
  });

  it("stores nothing and returns null for a product that is not the actor's, and refuses an invalid ID before any read", async () => {
    const missing = world({ source: null });
    expect(await captureEvidencePackage(request(), missing.deps)).toBeNull();
    expect(missing.calls.map((c) => c.fn)).toEqual(["loadEvidenceSource"]);
    for (const productId of [0, -1, 1.5, Number.NaN]) {
      const invalid = world();
      expect(await captureEvidencePackage(request({ productId }), invalid.deps)).toBeNull();
      expect(invalid.calls).toEqual([]);
    }
  });

  it("returns null when the store function finds the product out of scope, and fails when it reports another package", async () => {
    expect(await captureEvidencePackage(request(), world({ stored: () => null }).deps)).toBeNull();
    await expect(captureEvidencePackage(request(), world({ stored: () => ({ sha256: "0".repeat(64), created: true }) }).deps)).rejects.toThrow(/another hash/);
  });
});
