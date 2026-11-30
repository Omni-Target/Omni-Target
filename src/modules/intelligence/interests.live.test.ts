import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { META_API_VERSION } from "@/lib/meta-api";
import { INTEREST_RULES, recomputesExactly } from "./interests";

/**
 * Live check (Phase 5, task 7): Meta interest research for a staging store's products, against Meta's Marketing API.
 * Interest search is read only: nothing is published, created or spent. The research is recorded in the staging
 * database (0063). Requires LIVE_SHOP_DOMAIN, and META_APP_ID/META_APP_SECRET or a merchant Meta connection; LIVE_OUT
 * writes a summary. Takes one active product per product type (at most 15), so the products' evidence varies.
 */
const STAGING_REF = "eraycbxedmufsdvhtrvk";

describe("live Meta interest research", () => {
  it("verifies every interest with Meta, records it, reuses it without asking Meta again, and recomputes it from stored answers", async () => {
    const domain = process.env.LIVE_SHOP_DOMAIN;
    if (!domain) throw new Error("LIVE_SHOP_DOMAIN is required");
    if (!(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").includes(STAGING_REF)) throw new Error("Refusing: not the staging database");
    const { supabaseAdmin } = await import("@/platform/supabase");
    const repo = await import("./repository");
    const { researchProductInterests } = await import("./interest-research");
    const { data: shop } = await supabaseAdmin.from("shops").select("shop_key").eq("myshopify_domain", domain).maybeSingle();
    if (!shop) throw new Error("shop not found");
    const key = Number(shop.shop_key);
    const { data: products } = await supabaseAdmin.from("products").select("shopify_id, product_type").eq("shop_key", key).eq("status", "active")
      .order("shopify_id").limit(200);
    const byType = new Map<string, number>();
    for (const p of products ?? []) if (!byType.has(String(p.product_type ?? ""))) byType.set(String(p.product_type ?? ""), Number(p.shopify_id));
    const ids = [...byType.values()].slice(0, 15);

    let metaCalls = 0;
    const counting = ((input: RequestInfo | URL, init?: RequestInit) => {
      metaCalls += 1;
      const url = new URL(String(input));
      if (!/^\/v\d+\.\d+\/search$/.test(url.pathname) || init?.method && init.method !== "GET") throw new Error("only interest search may be called");
      return fetch(input, init);
    }) as typeof fetch;
    const ports = { ...repo.interestResearchPorts(), fetchImpl: counting };
    const tokens = await repo.interestSearchTokens(key);
    const started = Date.now();

    const first = await researchProductInterests(ports, key, ids, { requestedBy: "phase5-task7-live" });
    const firstCalls = metaCalls;
    for (const r of first) {
      for (const i of r.presentation.interests) {
        expect(i.meta_id).toMatch(/^\d+$/);
        expect(i.api_version).toBe(META_API_VERSION);
        expect(Date.now() - Date.parse(i.verified_at)).toBeLessThan(INTEREST_RULES.reverifyAfterDays * 86_400_000);
        expect(i.audience_lower).toBeGreaterThanOrEqual(INTEREST_RULES.minAudienceLowerBound);
        expect(i.display_name.toLowerCase()).not.toBe("online shopping");
      }
      expect(r.presentation.framing).toBe("advantage_plus_suggestions");
    }

    const second = await researchProductInterests(ports, key, ids, { requestedBy: "phase5-task7-live" });
    expect(metaCalls).toBe(firstCalls);
    expect(second.filter((r) => r.research_id).every((r) => r.reused)).toBe(true);

    const stored = await repo.latestInterestResearch(key, ids, true);
    for (const s of stored) expect(recomputesExactly(s)).toBe(true);
    const { data: termRows } = await supabaseAdmin.from("product_interests").select("outcome, meta_id, api_version, verified_at")
      .eq("shop_key", key).in("research_id", stored.map((s) => s.id));
    for (const t of termRows ?? []) if (t.outcome === "verified") expect(t.meta_id && t.api_version && t.verified_at).toBeTruthy();

    const titles = new Map((await repo.productInterestEvidence(key, ids)).products.map((p) => [p.product_id, `${p.title} (${p.product_type ?? "no type"})`]));
    const summary = {
      domain, as_of: new Date(started).toISOString(), api_version: META_API_VERSION, tokens_available: tokens.map((t) => t.kind),
      products: ids.length, meta_requests_first_run: firstCalls, meta_requests_second_run: metaCalls - firstCalls,
      recorded_runs: stored.map((s) => ({ product: titles.get(s.product_id), token_kind: s.token_kind, status: s.status, researched_at: s.researched_at,
        recomputes: recomputesExactly(s) })),
      outcomes: (termRows ?? []).reduce((acc: Record<string, number>, t) => ({ ...acc, [t.outcome]: (acc[t.outcome] ?? 0) + 1 }), {}),
      results: first.map((r) => ({ product: titles.get(r.product_id), status: r.presentation.status, reason: r.reason,
        interests: r.presentation.interests.map((i) => `${i.display_name} [${i.meta_id}] ${i.found_by} from ${i.seed.source}:${i.seed.term}`),
        not_found: r.presentation.not_found, rejected: r.presentation.rejected.map((x) => `${x.name}: ${x.reason}`), unchecked: r.presentation.unchecked,
        explanation: r.presentation.explanation })),
    };
    if (process.env.LIVE_OUT) writeFileSync(process.env.LIVE_OUT, JSON.stringify(summary, null, 2));
  }, 300_000);
});
